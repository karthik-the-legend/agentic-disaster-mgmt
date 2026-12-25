"""A translation must keep the hazard and the numbers, or say that it did not."""

import json

from agents.translator import TranslatorAgent, left_in_english, meaning_lost, numbers_lost

SMS = "AVALANCHE - Kupwara. Avoid area above 2,200m. Helpline 1078"


def _agent(monkeypatch, translations, readings):
    agent = TranslatorAgent()
    prompts = []

    def translate(prompt, *_a, **_k):
        prompts.append(prompt)
        return json.dumps(translations.pop(0))

    monkeypatch.setattr(agent, "_call_llm", translate)
    monkeypatch.setattr(agent._reader, "_call_llm", lambda *_a, **_k: json.dumps({"english": readings.pop(0)}))
    return agent, prompts


def test_wrong_hazard_is_caught_and_translated_again(monkeypatch):
    wrong = {"sms": "भूस्खलन - कुपवाड़ा 2200m 1078", "social": ""}
    right = {"sms": "हिमस्खलन - कुपवाड़ा 2200m 1078", "social": ""}
    agent, prompts = _agent(
        monkeypatch, [wrong, right],
        ["Landslide - Kupwara 2200m 1078", "Avalanche - Kupwara 2200m 1078"],
    )
    result = agent.translate(SMS, "", "hi")
    assert result["sms"] == right["sms"] and result["problems"] == []
    assert "it may say landslide" in prompts[1]


def test_a_mistake_that_stays_is_reported(monkeypatch):
    wrong = {"sms": "भूस्खलन 2200m 1078", "social": ""}
    agent, _ = _agent(monkeypatch, [wrong, wrong], ["Landslide 2200m 1078"] * 2)
    assert "it may not say avalanche" in agent.translate(SMS, "", "hi")["problems"]


def test_numbers_are_compared_in_any_script():
    assert numbers_lost(SMS, "ऊपर २२०० मीटर, १०७८") == []
    assert numbers_lost(SMS, "2200m") == ["the number 1078 is missing"]


def test_same_hazard_in_other_words_is_accepted():
    assert meaning_lost("FLOOD in Wai", "Wai is inundated") == []


def test_warning_words_left_in_english_are_reported():
    assert left_in_english("AVALANCHE - कुपवाड़ा CRITICAL") == ["'avalanche' is still in English", "'critical' is still in English"]
    assert left_in_english("हिमस्खलन #AvalancheAlert NDMA") == []
