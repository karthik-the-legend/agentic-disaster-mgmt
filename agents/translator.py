"""Translates reviewed alert drafts into Indian languages."""

from agents.base import BaseAgent
from config.constants import GROQ_MODEL_SMART

LANGUAGES = {
    "hi": "Hindi", "bn": "Bengali", "te": "Telugu", "mr": "Marathi", "ta": "Tamil", "gu": "Gujarati",
    "kn": "Kannada", "ml": "Malayalam", "pa": "Punjabi", "or": "Odia", "as": "Assamese", "ur": "Urdu",
}

SYSTEM_PROMPT = """You translate emergency alerts for the public in India.
Rules:
1. Keep every number, time, phone number and hashtag exactly as written.
2. Use short, everyday words a frightened person can follow. Use the native script.
3. Add nothing and leave nothing out. Do not soften or strengthen the warning.
Respond ONLY with JSON: {"sms": "...", "social": "..."}"""


class TranslatorAgent(BaseAgent):
    def __init__(self):
        super().__init__(name="translator", model=GROQ_MODEL_SMART, temperature=0.1)

    def run(self, input_data: dict) -> dict:
        return self.translate(**input_data)

    def translate(self, sms: str, social: str, language: str) -> dict:
        prompt = f"Translate into {LANGUAGES[language]}.\n\nSMS:\n{sms}\n\nSOCIAL:\n{social}"
        data = self._parse_json_response(self._call_llm(prompt, SYSTEM_PROMPT, json_mode=True))
        if not data.get("sms"):
            raise ValueError("Translator returned no text")
        return {"sms": str(data["sms"]), "social": str(data.get("social", ""))}

    def _build_prompt(self, input_data: dict) -> str:
        return ""
