"""Rule-based stand-in for the model: deterministic, offline and free, for local development.

It recognises English, romanised Hindi (Hinglish) and Devanagari Hindi using keyword rules. It is
deliberately simple; the Azure AI Foundry provider replaces it behind the same contract.
"""

from __future__ import annotations

import re

from salesagent.llm_gateway.contract import (
    Field,
    Intent,
    Language,
    Topic,
    Understanding,
    UnderstandRequest,
)

_WORD = re.compile(r"[\w\u0900-\u097F]+")
_PINCODE = re.compile(r"(?<!\d)[1-9]\d{5}(?!\d)")
_SIZE = re.compile(
    r"\d+\s*[x×]\s*\d+|\d+(?:\.\d+)?\s*(?:cm|inch|inches|in|ft|feet|फीट|सेमी|इंच)\b", re.IGNORECASE
)
_DEVANAGARI = re.compile(r"[\u0900-\u097F]")
_NUMBERED_OPTIONS = re.compile(
    r"(?:please\s+)?(?:(?P<buy>(?:i\s+)?(?:want|need)|add|order|mujhe|मुझे)\s+)?"
    r"(?P<numbers>\d{1,2}(?:(?:\s*[,&]\s*|\s+(?:and|along\s+with|aur|और)\s+)\d{1,2})*)"
    r"(?:\s+(?P<buy_suffix>chahiye|chaiye|चाहिए))?(?:\s+please)?[.!।]?",
    re.IGNORECASE,
)
_CATALOGUE_REQUEST = re.compile(
    r"(?:(?:show(?: me)?|send(?: me)?) (?:the )?)?(?:catalog(?:ue)?|कैटलॉग)[.!?।]?"
)

_HINGLISH = {
    "mujhe", "muje", "chahiye", "chaiye", "chahie", "hai", "hain", "kya", "kitna", "kitne",
    "kitni", "kaise", "kab", "aap", "aapka", "mera", "meri", "mere", "naam", "nahi", "nahin",
    "haan", "han", "ji", "theek", "thik", "dikhao", "dikhaiye", "batao", "bataiye", "karo",
    "karna", "lena", "lijiye", "bhejo", "pata", "ghar", "ke", "ka", "ki", "mein", "wala", "wali",
    "paise", "accha", "achha", "bahut", "namaste", "namaskar", "shukriya", "dhanyavaad", "abhi",
    "sab", "koi", "aur", "bhi", "toh", "kar", "dena", "dedo", "kardo", "lungi", "lunga", "badlo",
}  # fmt: skip

_NUMBER_WORDS = {
    "one": 1, "ek": 1, "एक": 1, "two": 2, "दो": 2, "three": 3, "teen": 3, "तीन": 3, "four": 4,
    "char": 4, "चार": 4, "five": 5, "paanch": 5, "panch": 5, "पाँच": 5, "पांच": 5, "six": 6,
    "chhe": 6, "छह": 6, "seven": 7, "saat": 7, "सात": 7, "eight": 8, "aath": 8, "आठ": 8,
    "nine": 9, "nau": 9, "नौ": 9, "ten": 10, "das": 10, "दस": 10,
}  # fmt: skip

_CONFIRM = {
    "yes", "y", "yeah", "yep", "yup", "ok", "okay", "confirm", "confirmed", "sure", "haan", "han",
    "ha", "haanji", "ji", "theek", "thik", "हाँ", "हां", "जी", "ठीक", "कन्फर्म", "kar", "karo",
    "kardo", "do", "dedo", "place", "order", "it", "please", "pls", "hai", "bilkul", "done", "go",
    "ahead", "सही", "कर", "दो", "है", "बिल्कुल", "my", "the", "this", "now", "mera",
}  # fmt: skip
_CONFIRM_STRONG = {
    "yes", "y", "yeah", "yep", "yup", "ok", "okay", "confirm", "confirmed", "sure", "haan", "han",
    "ha", "haanji", "theek", "thik", "हाँ", "हां", "ठीक", "कन्फर्म", "bilkul", "done", "सही",
    "बिल्कुल",
}  # fmt: skip
_DECLINE_STRONG = {
    "no",
    "nope",
    "nahi",
    "nahin",
    "na",
    "नहीं",
    "नही",
    "wait",
    "ruko",
    "रुको",
    "mat",
    "मत",
    "dont",
}
_DECLINE_FILLER = {"thanks", "thank", "you", "please", "abhi", "अभी", "now", "not", "don't", "t"}
_QUESTION_START = {
    "what", "how", "when", "do", "does", "is", "can", "which", "kya", "kitna", "kab", "kaise",
    "क्या", "कितना", "कब", "कैसे",
}  # fmt: skip

_HUMAN = (
    "human", "real person", "representative", "customer care", "customer service", "manager",
    "talk to someone", "speak to", "call me", "complaint", "shikayat", "insaan", "शिकायत",
    "कस्टमर केयर", "बात करनी", "बात करना", "इंसान",
)  # fmt: skip
_REMOVE = ("remove", "delete", "hatao", "hata do", "hata de", "nikal", "हटा", "निकाल")
_CANCEL = ("cancel", "start over", "reset", "clear cart", "empty cart", "रद्द", "कैंसल", "निरस्त")
_CART = ("cart", "my order", "order summary", "what did i order", "कार्ट", "मेरा ऑर्डर", "summary")
_CHANGE = ("change", "update", "wrong", "badal", "badlo", "बदल")
_FIELD_WORDS: dict[str, Field] = {
    "address": "address", "pata": "address", "पता": "address",
    "name": "name", "naam": "name", "नाम": "name",
}  # fmt: skip
_POLICY: dict[Topic, tuple[str, ...]] = {
    "delivery": ("delivery", "deliver", "shipping", "ship", "courier", "kitne din", "कितने दिन",
                 "डिलीवरी", "कब तक"),
    "returns": ("return", "refund", "exchange", "replace", "वापस", "वापसी", "रिटर्न"),
    "payment": ("payment", "pay", "cod", "cash on", "upi", "paise", "भुगतान", "पेमेंट", "पैसे"),
}  # fmt: skip
_ADD = (
    "want", "need", "buy", "order", "take", "add", "get me", "book", "purchase", "i'll have",
    "chahiye", "chaiye", "chahie", "lena", "lunga", "lungi", "le lo", "lijiye", "kharid", "dena",
    "de do", "dedo", "खरीद", "चाहिए", "लेना", "लूँगा", "लूंगा", "दे दो", "ले लो",
)  # fmt: skip
_INFO = (
    "price", "cost", "rate", "detail", "tell me about", "kitne ka", "kitna", "कीमत", "दाम",
    "jaankari", "जानकारी", "size", "colour", "color", "material", "available", "stock", "kya hai",
    "क्या है", "कितने का", "कितना",
)  # fmt: skip
_BROWSE = (
    "catalog", "catalogue", "products", "items", "what do you have", "what do you sell", "show me",
    "show all", "kya kya", "dikhao", "dikhaiye", "दिखाओ", "दिखाइए", "दिखाएं", "options", "list",
    "collection", "range", "browse", "सब कुछ",
)  # fmt: skip
_OPT_OUT = (
    "stop", "unsubscribe", "opt out", "optout", "do not message", "don't message", "dont message",
    "do not contact", "mat bhejo", "message mat", "band karo", "बंद करो", "मैसेज मत", "संदेश न भेजें",
    "मैसेज न भेजें",
)  # fmt: skip
_OPT_IN_WORDS = {"start", "subscribe", "resume", "शुरू", "शुरु"}
_OPT_IN_FILLER = {"please", "again", "reminders", "करें", "karo", "kijiye", "हाँ", "haan"}
_THANKS = ("thank", "thanks", "shukriya", "dhanyavaad", "धन्यवाद", "शुक्रिया", "bye", "alvida")
_GREETING = {"hi", "hii", "hello", "hey", "namaste", "namaskar", "नमस्ते", "नमस्कार", "hlo"}

_NAME_ALWAYS = re.compile(
    r"(?:my name is|name is|mera naam|mera name|naam|name)\s*[:\-]?\s*"
    r"(?P<n>[A-Za-z][A-Za-z .'-]{1,40}?)(?=\s*(?:,|\.|\bhai\b|\band\b|\bfrom\b|\bat\b|\d|$))",
    re.IGNORECASE,
)
_NAME_EXPECTED = re.compile(
    r"(?:i am|i'm|im|this is|it's|its)\s+(?P<n>[A-Za-z][A-Za-z .'-]{1,40}?)"
    r"(?=\s*(?:,|\.|\band\b|\bfrom\b|\bat\b|\d|$))",
    re.IGNORECASE,
)
_NAME_DEVANAGARI = re.compile(
    r"(?:मेरा नाम|नाम)\s*[:\-]?\s*(?P<n>[\u0900-\u097F ]{2,40}?)(?=\s*(?:है|,|।|\.|$))"
)
_ADDRESS_LABEL = re.compile(r"(?:address|pata|पता)\s*[:\-]\s*(?P<a>.+)", re.IGNORECASE | re.DOTALL)


def _has(text: str, phrases: tuple[str, ...]) -> bool:
    """Whole-word match for Latin phrases (allowing simple suffixes), substring for Devanagari."""
    for phrase in phrases:
        if phrase.isascii():
            pattern = rf"(?<![a-z0-9]){re.escape(phrase)}(?:s|es|ed|ing|y)?(?![a-z0-9])"
            if re.search(pattern, text):
                return True
        elif phrase in text:
            return True
    return False


def _title(name: str) -> str:
    name = " ".join(name.split()[:4]).strip(" .,-")
    return name.title() if name.isascii() else name


def is_plain_confirmation(text: str) -> bool:
    """True only for a bare yes (e.g. 'yes please', 'haan kar do'). Orders are never confirmed on
    anything looser, whichever model is in use."""
    words = set(_WORD.findall(text.lower()))
    return bool(words) and words <= _CONFIRM and bool(words & _CONFIRM_STRONG)


class FakeLlmGateway:
    def understand(self, request: UnderstandRequest) -> Understanding:
        text = request.text.strip()
        lowered = text.lower()
        words = _WORD.findall(lowered)
        language = self._language(text, words)
        pincode_match = _PINCODE.search(text)
        pincode = pincode_match.group() if pincode_match else None

        def result(intent: Intent, **fields: object) -> Understanding:
            return Understanding(intent=intent, language=language, **fields)  # type: ignore[arg-type]

        if re.fullmatch(r"\d{1,2}", text):
            return result("other", bare_number=int(text))
        if request.has_numbered_options and (selection := _NUMBERED_OPTIONS.fullmatch(text)):
            numbers = tuple(int(n) for n in re.findall(r"\d+", selection["numbers"]))
            intent: Intent = "add_item" if selection["buy"] or selection["buy_suffix"] else "other"
            return result(intent, option_numbers=numbers)
        if request.expecting == "address" and pincode and re.fullmatch(r"\d{6}", text):
            return result("provide_details", pincode=pincode)
        if _has(lowered, _HUMAN):
            return result("human")
        if _has(lowered, _OPT_OUT):
            return result("opt_out")
        if words and set(words) & _OPT_IN_WORDS and set(words) <= _OPT_IN_WORDS | _OPT_IN_FILLER:
            return result("opt_in")
        if _has(lowered, _REMOVE):
            return result("remove_item")
        if _has(lowered, _CANCEL):
            return result("cancel")
        if _has(lowered, _CHANGE) and any(word in words for word in _FIELD_WORDS):
            field = next(_FIELD_WORDS[word] for word in words if word in _FIELD_WORDS)
            return result("change_details", field=field)
        if _has(lowered, _CART) and not is_plain_confirmation(text):
            return result("view_cart")
        if _CATALOGUE_REQUEST.fullmatch(lowered):
            return result("browse")

        word_set = set(words)
        if is_plain_confirmation(text):
            return result("confirm")
        if (
            word_set
            and word_set & _DECLINE_STRONG
            and word_set <= _DECLINE_STRONG | _DECLINE_FILLER
        ):
            return result("decline")

        deadline = re.search(
            r"\b(?:\d+|one|two|three)\s+(?:working )?days?\b|\b(?:tomorrow|today|urgent|express)\b"
            r"|\bby\s+([A-Z][a-z]+)\b", text
        )
        if _has(lowered, _POLICY["delivery"]) or deadline:
            destination = re.search(r"\b(?:for|to|in) ([A-Z][a-z]{2,})\b", text)
            items = text[:deadline.start()] if deadline else text
            count = self._quantity(items, _WORD.findall(items.lower()), language)
            buying = bool(count or _has(items.lower(), _ADD)) and not re.search(
                r"\b(?:need|want)\s+(?:it|this|delivery|shipping)\b", items, re.I
            )
            return result(
                "add_item" if buying else "policy", topic="delivery",
                quantity=count if buying else None,
                destination=destination[1] if destination else None,
                deadline=(deadline[1] or deadline[0]) if deadline else None,
            )
        quantity = self._quantity(text, words, language)
        is_question = "?" in text or (bool(words) and words[0] in _QUESTION_START)
        wants_to_add = _has(lowered, _ADD) or quantity is not None

        if request.expecting and not is_question:
            if (
                request.expecting == "address" and text.isalpha() and text.istitle()
                and lowered not in _GREETING and lowered not in _THANKS
            ):
                return result("other", surname=text)
            details = self._details(request.expecting, text, pincode, wants_to_add)
            if details is not None:
                return result("provide_details", **details)
        elif pincode and len(text) >= 25 and "," in text:
            return result("provide_details", address=text, pincode=pincode)

        for topic, phrases in _POLICY.items():
            if _has(lowered, phrases):
                return result("policy", topic=topic)
        if wants_to_add:
            return result("add_item", quantity=quantity)
        if _has(lowered, _INFO):
            return result("product_info")
        if _has(lowered, _BROWSE):
            return result("browse")
        if _has(lowered, _THANKS):
            return result("thanks")
        if words and len(words) <= 4 and word_set & _GREETING:
            return result("greeting")
        return result("other")

    @staticmethod
    def _language(text: str, words: list[str]) -> Language | None:
        if _DEVANAGARI.search(text):
            return "hi"
        if any(word in _HINGLISH for word in words):
            return "hinglish"
        if any(len(word) >= 3 and word.isascii() and word.isalpha() for word in words):
            return "en"
        return None

    @staticmethod
    def _quantity(text: str, words: list[str], language: Language | None) -> int | None:
        stripped = _PINCODE.sub(" ", _SIZE.sub(" ", text.lower()))
        stripped = re.sub(r"\b\d+\s*(?:days?|hours?|minutes?)\b", " ", stripped)
        match = re.search(r"(?<![\w.])(\d{1,2})(?![\w.])", stripped)
        if match and 1 <= int(match.group(1)) <= 99:
            return int(match.group(1))
        for word in words:
            if word == "do" and language != "hinglish":
                continue
            if word in _NUMBER_WORDS:
                return _NUMBER_WORDS[word]
        return None

    @staticmethod
    def _details(
        expecting: Field, text: str, pincode: str | None, wants_to_add: bool
    ) -> dict[str, str | None] | None:
        if expecting == "name":
            for pattern in (_NAME_DEVANAGARI, _NAME_ALWAYS, _NAME_EXPECTED):
                found = pattern.search(text)
                if found:
                    found_address = pincode is not None and len(text) >= 25
                    extra = {"address": text, "pincode": pincode} if found_address else {}
                    return {"name": _title(found.group("n")), **extra}
            few_words = 0 < len(text.split()) <= 4
            is_greeting = bool(set(_WORD.findall(text.lower())) & (_GREETING | _OPT_IN_WORDS))
            if few_words and not wants_to_add and not is_greeting and not re.search(r"\d", text):
                return {"name": _title(text)}
            return None
        labelled = _ADDRESS_LABEL.search(text)
        address = labelled.group("a").strip() if labelled else text
        if wants_to_add and not pincode:
            return None
        if len(address) < 6:
            return None
        return {"address": address, "pincode": pincode}
