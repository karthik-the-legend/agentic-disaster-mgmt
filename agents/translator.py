"""
Translates alert drafts into Indian languages, then reads them back.

A wrong hazard name is easy to miss for an officer who does not read the
language: a test run once turned "avalanche" into the Hindi for "landslide".
So a second model, which never sees the original, puts each translation back
into English, and the hazard names and numbers are compared in code.
"""

import re

from agents.base import BaseAgent
from config.constants import GROQ_MODEL_FAST, GROQ_MODEL_SMART

LANGUAGES = {
    "hi": "Hindi", "bn": "Bengali", "te": "Telugu", "mr": "Marathi", "ta": "Tamil", "gu": "Gujarati",
    "kn": "Kannada", "ml": "Malayalam", "pa": "Punjabi", "or": "Odia", "as": "Assamese", "ur": "Urdu",
}

SYSTEM_PROMPT = """You translate emergency alerts for the public in India.
Rules:
1. Keep every number, time, phone number and hashtag exactly as written.
2. Translate every word, also those in capitals such as the hazard and severity. Use the native script and
   the short, everyday word a frightened villager knows, not the English word spelled in that script.
   Only agency names, hashtags and links may stay in Latin letters.
3. Name the exact hazard. An avalanche is snow and is not a landslide; a cyclone, a storm, a flood
   and a tsunami are all different words.
4. Add nothing and leave nothing out. Do not soften or strengthen the warning.
Respond ONLY with JSON: {"sms": "...", "social": "..."}"""

BACK_PROMPT = """Translate this Indian-language emergency message into plain English, word for word.
Report what it says, even if it looks wrong. Do not correct it. Respond ONLY with JSON: {"english": "..."}"""

# Each hazard with the English words that count as naming it.
HAZARD_WORDS = {
    "avalanche": r"avalanche|snow ?slide",
    "landslide": r"land ?slide|land ?slip|mud ?slide",
    "earthquake": r"earth ?quake|quake|tremor",
    "tsunami": r"tsunami",
    "cyclone": r"cyclon|hurricane|typhoon",
    "flood": r"flood|inundat|deluge",
    "heatwave": r"heat ?wave|heat|hot wind",
    "lightning": r"lightning|thunder",
    "fire": r"fire|blaze",
    "volcano": r"volcan|eruption",
    "drought": r"drought",
}


def meaning_lost(original: str, back: str) -> list[str]:
    """What the English read-back got wrong, in words an officer can act on."""
    problems = []
    for hazard, words in HAZARD_WORDS.items():
        said, read = (bool(re.search(words, t, re.I)) for t in (original, back))
        if said and not read:
            problems.append(f"it may not say {hazard}")
        elif hazard in ("avalanche", "landslide", "tsunami") and read and not said:
            problems.append(f"it may say {hazard}")
    return problems


def left_in_english(translated: str) -> list[str]:
    """Warning words the model did not translate. Hashtags and links may stay."""
    text = re.sub(r"#\S+|https?://\S+", " ", translated)
    words = "|".join([*HAZARD_WORDS.values(), "critical", "severity", "avoid", "danger", "evacuat", "warning"])
    found = {m.lower() for m in re.findall(rf"\b(?:{words})", text, re.I)}
    return [f"'{w}' is still in English" for w in sorted(found)]


def numbers_lost(original: str, translated: str) -> list[str]:
    """Numbers missing from the translation. int() reads every Indian script."""
    def numbers(text):
        return {int(n) for n in re.findall(r"\d+", re.sub(r"(?<=\d),(?=\d)", "", text))}

    return [f"the number {n} is missing" for n in sorted(numbers(original) - numbers(translated))]


class _Reader(BaseAgent):
    """Reads a translation without knowing what it was meant to say."""

    def run(self, input_data: dict) -> dict:
        raise NotImplementedError

    def _build_prompt(self, input_data: dict) -> str:
        return ""


class TranslatorAgent(BaseAgent):
    def __init__(self):
        super().__init__(name="translator", model=GROQ_MODEL_SMART, temperature=0.1)
        self._reader = _Reader(name="back_translator", model=GROQ_MODEL_FAST, temperature=0.0)

    def run(self, input_data: dict) -> dict:
        return self.translate(**input_data)

    def translate(self, sms: str, social: str, language: str) -> dict:
        prompt = f"Translate into {LANGUAGES[language]}.\n\nSMS:\n{sms}\n\nSOCIAL:\n{social}"
        first = self._attempt(prompt, sms, social)
        if not first["problems"]:
            return first
        self.logger.warning(f"{language} translation failed its check: {first['problems']}")
        again = self._attempt(
            f"{prompt}\n\nAn earlier translation was rejected: {'; '.join(first['problems'])}.", sms, social
        )
        return min(first, again, key=lambda t: len(t["problems"]))

    def _attempt(self, prompt: str, sms: str, social: str) -> dict:
        data = self._parse_json_response(self._call_llm(prompt, SYSTEM_PROMPT, json_mode=True))
        if not data.get("sms"):
            raise ValueError("Translator returned no text")
        text = {"sms": str(data["sms"]), "social": str(data.get("social") or "") if social.strip() else ""}
        back, problems = {}, []
        for key, original in (("sms", sms), ("social", social)):
            if not text[key]:
                continue
            problems += numbers_lost(original, text[key]) + left_in_english(text[key])
            back[key] = self._read_back(text[key])
            if back[key]:
                problems += meaning_lost(original, back[key])
            else:
                problems.append("it could not be read back for checking")
        return {**text, "back": back, "problems": list(dict.fromkeys(problems))}

    def _read_back(self, text: str) -> str:
        try:
            raw = self._reader._call_llm(text, BACK_PROMPT, json_mode=True)
            return str(self._reader._parse_json_response(raw).get("english") or "")
        except Exception as e:
            self.logger.warning(f"Read-back failed: {e!r}")
            return ""

    def _build_prompt(self, input_data: dict) -> str:
        return ""
