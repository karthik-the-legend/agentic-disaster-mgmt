from abc import ABC, abstractmethod
import asyncio
import json
import logging
import time

from groq import Groq, AsyncGroq
from groq import RateLimitError, APIError, APIConnectionError, AuthenticationError

from config.constants import (
    GROQ_API_KEY,
    GROQ_MODEL_FAST as MODEL_FAST,
    MAX_RETRIES,
    RETRY_BASE_DELAY,
    MAX_TOKENS,
    TEMPERATURE,
    LLM_TIMEOUT_SECONDS,
)


def _setup_logger(name: str) -> logging.Logger:
    """Create a JSON-formatted logger for an agent."""
    logger = logging.getLogger(name)
    if not logger.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(
            logging.Formatter(
                '{"time":"%(asctime)s","agent":"%(name)s","level":"%(levelname)s","msg":%(message)s}'
            )
        )
        logger.addHandler(handler)
    logger.setLevel(logging.INFO)
    return logger


class BaseAgent(ABC):
    """
    Abstract base class for all disaster management agents.

    Provides:
      - Groq client (sync + async) — free tier, very fast
      - Retry logic with exponential backoff
      - JSON-formatted structured logging
      - Execution time tracking

    All agents must implement: run(input_data) -> dict
    """

    def __init__(
        self,
        name: str,
        model: str = MODEL_FAST,
        temperature: float = TEMPERATURE,
        max_tokens: int = MAX_TOKENS,
    ):
        self.name = name
        self.model = model
        self.temperature = temperature
        self.max_tokens = max_tokens
        # Explicit timeout: no external LLM call should be able to hang
        # the pipeline indefinitely (see config.constants.LLM_TIMEOUT_SECONDS).
        # The SDK raises on a missing key. A placeholder lets the app start
        # without one: calls then fail fast and each agent uses its fallback.
        key = GROQ_API_KEY or "not-configured"
        self.client = Groq(api_key=key, timeout=LLM_TIMEOUT_SECONDS)
        self.async_client = AsyncGroq(api_key=key, timeout=LLM_TIMEOUT_SECONDS)
        self.logger = _setup_logger(name)
        self._call_count = 0

    # ─────────────────────────────────────────────────────
    # ABSTRACT INTERFACE — must be implemented by subclasses
    # ─────────────────────────────────────────────────────
    @abstractmethod
    def run(self, input_data: dict) -> dict:
        """
        Process input and return structured output.
        Must be implemented by every agent subclass.
        """
        pass

    @abstractmethod
    def _build_prompt(self, input_data: dict) -> str:
        """Build the prompt string for this agent's task."""
        pass

    # ─────────────────────────────────────────────────────
    # LLM CALLER — with retry + exponential backoff
    # ─────────────────────────────────────────────────────
    def _call_llm(
        self,
        prompt: str,
        system_prompt: str = "",
        json_mode: bool = False,
    ) -> str:
        """
        Call the LLM with retry logic.

        Args:
            prompt: The user message to send
            system_prompt: Optional system context
            json_mode: If True, forces JSON output format

        Returns:
            The LLM's response text
        """
        messages = []
        if system_prompt:
            messages.append({"role": "system", "content": system_prompt})
        messages.append({"role": "user", "content": prompt})

        kwargs = {
            "model": self.model,
            "messages": messages,
            "temperature": self.temperature,
            "max_tokens": self.max_tokens,
        }
        if json_mode:
            kwargs["response_format"] = {"type": "json_object"}
        if "gpt-oss" in self.model:
            # Reasoning tokens count against max_tokens. Left at the default
            # effort they can use all of it, and Groq then rejects the empty
            # answer with json_validate_failed.
            kwargs["reasoning_effort"] = "low"

        for attempt in range(MAX_RETRIES):
            try:
                start = time.time()
                response = self.client.chat.completions.create(**kwargs)
                duration = time.time() - start
                self._call_count += 1

                self.log(
                    "llm_call",
                    {
                        "model": self.model,
                        "duration_s": round(duration, 3),
                        "tokens_used": response.usage.total_tokens,
                        "call_number": self._call_count,
                    },
                )
                return response.choices[0].message.content

            except AuthenticationError:
                raise  # retrying cannot fix a bad key

            except RateLimitError:
                wait = RETRY_BASE_DELAY * (2**attempt)
                self.log("rate_limit_retry", {"attempt": attempt + 1, "wait_s": wait})
                time.sleep(wait)

            except (APIError, APIConnectionError) as e:
                if attempt == MAX_RETRIES - 1:
                    self.log("llm_call_failed", {"error": str(e)}, level="ERROR")
                    raise
                wait = RETRY_BASE_DELAY * (2**attempt)
                time.sleep(wait)

        raise RuntimeError(f"LLM call failed after {MAX_RETRIES} retries")

    # ─────────────────────────────────────────────────────
    # ASYNC LLM CALLER
    # ─────────────────────────────────────────────────────
    async def _call_llm_async(
        self, prompt: str, system_prompt: str = "", json_mode: bool = False
    ) -> str:
        """Async version of _call_llm for use with asyncio.gather()."""
        messages = []
        if system_prompt:
            messages.append({"role": "system", "content": system_prompt})
        messages.append({"role": "user", "content": prompt})

        kwargs = {
            "model": self.model,
            "messages": messages,
            "temperature": self.temperature,
            "max_tokens": self.max_tokens,
        }
        if json_mode:
            kwargs["response_format"] = {"type": "json_object"}
        if "gpt-oss" in self.model:
            # Reasoning tokens count against max_tokens. Left at the default
            # effort they can use all of it, and Groq then rejects the empty
            # answer with json_validate_failed.
            kwargs["reasoning_effort"] = "low"

        # Defense in depth on top of the client's own timeout: an
        # asyncio.gather(..., return_exceptions=True) caller (see
        # CoordinatorAgent) can only recover from a *raised* exception —
        # a hang wouldn't raise anything for it to catch without this.
        try:
            response = await asyncio.wait_for(
                self.async_client.chat.completions.create(**kwargs),
                timeout=LLM_TIMEOUT_SECONDS,
            )
        except asyncio.TimeoutError as e:
            self.log(
                "llm_call_async_timeout", {"timeout_s": LLM_TIMEOUT_SECONDS}, level="ERROR"
            )
            raise TimeoutError(f"LLM call timed out after {LLM_TIMEOUT_SECONDS}s") from e
        return response.choices[0].message.content

    # ─────────────────────────────────────────────────────
    # JSON PARSER — safely extract structured output
    # ─────────────────────────────────────────────────────
    def _parse_json_response(self, text: str) -> dict:
        """
        Safely parse JSON from LLM response.
        Handles markdown code fences the LLM sometimes adds.
        """
        text = text.strip()
        if text.startswith("```"):
            lines = text.split("\n")
            text = "\n".join(lines[1:-1])
        try:
            return json.loads(text)
        except json.JSONDecodeError as e:
            self.log(
                "json_parse_error", {"error": str(e), "text_preview": text[:200]}, level="WARNING"
            )
            return {}

    # ─────────────────────────────────────────────────────
    # STRUCTURED LOGGER
    # ─────────────────────────────────────────────────────
    def log(self, event: str, data: dict = None, level: str = "INFO") -> None:
        """
        Emit a structured JSON log event.

        Args:
            event: What happened (e.g. "llm_call", "incident_processed")
            data: Additional context to log
            level: "INFO", "WARNING", "ERROR"
        """
        payload = {"event": event}
        if data:
            payload.update(data)
        msg = json.dumps(payload)
        getattr(self.logger, level.lower())(msg)
