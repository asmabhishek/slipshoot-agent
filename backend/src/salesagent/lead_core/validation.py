"""Deterministic validation for customer details and abusive content.

Kept in ``lead_core`` so both the data boundary (``Lead.details_complete``) and the agent runtime
enforce the exact same rules without duplicating logic.
"""

from __future__ import annotations

import re

_PINCODE_RE = re.compile(r"^[1-9][0-9]{5}$")
_ANY_PIN_RE = re.compile(r"(?<!\d)\d{6}(?!\d)")

# Whole-word English, Hinglish and Hindi profanity / abusive insults.
_ABUSE_RE = re.compile(
    r"(?<!\w)(?:"
    r"fuck(?:ing|ed|er|s)?|shit(?:ty|s)?|bullshit|bitch(?:es)?|bastard(?:s)?|"
    r"asshole(?:s)?|dick(?:head)?|cunt|whore|slut|"
    r"idiot(?:s)?|moron(?:s)?|stupid|dumbass|loser(?:s)?|shut\s+up|"
    r"chutiya|madarchod|bhenchod|behenchod|bhosdike|harami|kamina|kamine|gandu|randi|"
    r"bewakoof|ullu|gadha|"
    r"चूतिया|मादरचोद|बहनचोद|भोसड़ीके|हरामी|कमीना|कमीने|गांडू|रंडी|बेवकूफ|गधा"
    r")(?!\w)",
    re.IGNORECASE | re.UNICODE,
)

# Phrases that indicate conversational text or placeholder junk rather than a postal address.
_NON_ADDRESS_RE = re.compile(
    r"\b(?:my name|shipping|delivery|days?|hours?|minutes?|please|can you|i was|i will|"
    r"test(?:ing|mony)?|dummy|asdf|qwerty|sample|none|n/a)\b",
    re.IGNORECASE,
)

# Recognised Indian postal / locality markers in English and Hindi.
_ADDRESS_MARKER_RE = re.compile(
    r"(?<!\w)(?:"
    r"house|h\.?\s*no\.?|flat|apt|apartments?|floor|plot|door|villa|tower|building|bhavan|"
    r"road|rd|lane|street|st|marg|cross|main|avenue|ave|highway|"
    r"sector|sec|block|phase|colony|nagar|vihar|enclave|park|garden|layout|extension|extn|"
    r"chowk|bazar|bazaar|puram|pura|ganj|bagh|village|gram|society|residency|heights|"
    r"plaza|complex|arcade|chambers|mansion|cottage|bungalow|near|opp|opposite|behind|"
    r"मार्ग|रोड|गली|ग्राम|नगर|मकान|कॉलोनी|सेक्टर|ब्लॉक|विहार|पार्क|चौक|बाज़ार|बाजार"
    r")(?!\w)",
    re.IGNORECASE | re.UNICODE,
)

# Official India Post 2-digit PIN prefixes for major cities/regions (used only to flag clear
# mismatches when the customer already named a destination city).
_CITY_PIN_PREFIXES: dict[str, tuple[str, ...]] = {
    "delhi": ("11",),
    "new delhi": ("11",),
    "gurgaon": ("12",),
    "gurugram": ("12",),
    "faridabad": ("12",),
    "chandigarh": ("16",),
    "noida": ("20",),
    "ghaziabad": ("20",),
    "lucknow": ("22",),
    "kanpur": ("20",),
    "agra": ("28",),
    "jaipur": ("30",),
    "jodhpur": ("34",),
    "udaipur": ("31",),
    "ahmedabad": ("38",),
    "surat": ("39",),
    "vadodara": ("39",),
    "mumbai": ("40",),
    "navi mumbai": ("40",),
    "thane": ("40",),
    "goa": ("40",),
    "panaji": ("40",),
    "pune": ("41",),
    "nagpur": ("44",),
    "indore": ("45",),
    "bhopal": ("46",),
    "hyderabad": ("50",),
    "bengaluru": ("56",),
    "bangalore": ("56",),
    "mysuru": ("57",),
    "mysore": ("57",),
    "mangalore": ("57",),
    "mangaluru": ("57",),
    "chennai": ("60",),
    "coimbatore": ("64",),
    "kochi": ("68",),
    "cochin": ("68",),
    "thiruvananthapuram": ("69",),
    "kolkata": ("70",),
    "calcutta": ("70",),
    "bhubaneswar": ("75",),
    "guwahati": ("78",),
    "guhati": ("78",),
    "assam": ("78",),
    "shillong": ("79",),
    "patna": ("80",),
    "ranchi": ("83",),
}


def contains_abuse(text: str | None) -> bool:
    """True when ``text`` contains profanity or abusive insults."""
    return bool(text and _ABUSE_RE.search(text))


def valid_indian_pincode(pincode: str | None) -> bool:
    """True for a 6-digit Indian PIN in the assigned India Post prefix range (11-85)."""
    if not pincode or not _PINCODE_RE.fullmatch(pincode):
        return False
    prefix = int(pincode[:2])
    return 11 <= prefix <= 85


def city_pincode_mismatch(city: str | None, pincode: str | None) -> bool:
    """True only when ``city`` is a known Indian city and ``pincode`` falls outside its prefix."""
    if not city or pincode is None or not valid_indian_pincode(pincode):
        return False
    prefixes = _CITY_PIN_PREFIXES.get(city.strip().casefold())
    if not prefixes:
        return False
    return not pincode.startswith(prefixes)


def address_city_mismatch(address: str | None, pincode: str | None) -> str | None:
    """If ``address`` names a known Indian city whose India Post prefix disagrees with ``pincode``,
    return that city name; otherwise None."""
    if not address or pincode is None or not valid_indian_pincode(pincode):
        return None
    lowered = address.casefold()
    for city, prefixes in _CITY_PIN_PREFIXES.items():
        if re.search(rf"(?<!\w){re.escape(city)}(?!\w)", lowered) and not pincode.startswith(
            prefixes
        ):
            return city.title()
    return None


def plausible_address(address: str | None, pincode: str | None = None) -> bool:
    """Structural and safety check for a delivery address.

    Rejects profanity, conversational text, placeholder words, and strings without a recognised
    postal/locality marker. Does not claim external courier serviceability.
    """
    if not address or "?" in address or len(address) > 300 or contains_abuse(address):
        return False
    if pincode is not None and not valid_indian_pincode(pincode):
        return False
    pins = _ANY_PIN_RE.findall(address)
    if pins and (not pincode or pins != [pincode]):
        return False
    street = address.replace(pincode, "") if pincode else address
    if _NON_ADDRESS_RE.search(street):
        return False
    words = [word for word in street.split() if any(c.isalpha() for c in word)]
    if len(words) < 3:
        return False
    marker = _ADDRESS_MARKER_RE.search(street) is not None
    numbered = any(c.isdigit() for c in street)
    return marker and (numbered or "," in street)
