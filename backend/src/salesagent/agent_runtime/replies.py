"""Reply wording in English, Hindi (Devanagari) and Hinglish.

Every fact comes from the approved catalogue. Product IDs stay internal.
"""

from __future__ import annotations

from salesagent.knowledge import BusinessProfile, Catalogue, Product, Variant
from salesagent.llm_gateway import Field, Language, Topic
from salesagent.orders import Line, Order, Totals, order_totals


def inr(amount: int) -> str:
    """Indian digit grouping: 1,23,456."""
    digits = str(abs(amount))
    if len(digits) > 3:
        head, tail = digits[:-3], digits[-3:]
        groups: list[str] = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        digits = ",".join([*groups, tail])
    return f"₹{digits}"


def _pick(lang: Language, en: str, hi: str, hinglish: str) -> str:
    return {"en": en, "hi": hi, "hinglish": hinglish}[lang]


class Replies:
    def __init__(
        self, catalogue: Catalogue, profile: BusinessProfile, channel: str = "whatsapp"
    ) -> None:
        self._c = catalogue
        self._p = profile
        self._channel = channel

    def _pname(self, product: Product, lang: Language) -> str:
        return product.name_hi if lang == "hi" else product.name

    def _line_name(self, line: Line, lang: Language) -> str:
        product = self._c.get(line.product_id)
        name = self._pname(product, lang) if product else line.name
        multi = product is not None and len(product.variants) > 1
        return f"{name} ({line.variant_label})" if multi else name

    def _variant_text(self, product: Product, variant: Variant, lang: Language) -> str:
        name = self._pname(product, lang)
        return f"{name} ({variant.label})" if len(product.variants) > 1 else name

    def intro(self, lang: Language) -> str:
        p = self._p
        if p.greeting.get(lang):
            return p.greeting[lang]
        b, who = p.name, p.assistant_name
        offering = p.offering[lang]
        return _pick(
            lang,
            (
                f"Hello! I'm {who}, the AI assistant of {b}."
                if who
                else f"Hello! I'm the AI assistant of {b}."
            )
            + f" I can help you choose {offering} and place an order.",
            (
                f"नमस्ते! मेरा नाम {who} है, मैं {b} से AI असिस्टेंट हूँ"
                if who
                else f"नमस्ते! मैं {b} का AI असिस्टेंट हूँ"
            )
            + f" और {offering} चुनने व ऑर्डर देने में आपकी मदद के लिए यहाँ हूँ।",
            (
                f"Namaste! Mera naam {who} hai, main {b} se AI assistant hoon."
                if who
                else f"Namaste! Main {b} ka AI assistant hoon."
            )
            + f" {offering[:1].upper()}{offering[1:]} chunne aur order dene mein aapki madad "
            "ke liye yahan hoon.",
        )

    def ask_need(self, lang: Language) -> str:
        examples = self._p.examples[lang]
        return _pick(
            lang,
            f"What are you looking for? For example: {examples}. Say 'catalogue' to see "
            "everything.",
            f"आप क्या ढूँढ रहे हैं? जैसे: {examples}। सब कुछ देखने के लिए 'कैटलॉग' लिखें।",
            f"Aap kya dhoondh rahe hain? Jaise: {examples}. Sab kuch dekhne ke liye 'catalogue' "
            "likhein.",
        )

    def catalogue_list(self, lang: Language) -> str:
        rows = "\n".join(
            f"{i}. {self._pname(p, lang)} - "
            + _pick(lang, "from ", "शुरुआत ", "shuru ")
            + inr(p.lowest_price)
            for i, p in enumerate(self._c.products, 1)
        )
        tail = _pick(
            lang,
            "Reply with an item number for details, or tell me which item numbers you want to order.",
            "विवरण के लिए आइटम नंबर भेजें, या ऑर्डर करने के लिए मनचाहे आइटम के नंबर बताएँ।",
            "Details ke liye item number bhejein, ya order ke liye manpasand item ke number bataiye.",
        )
        head = _pick(lang, "Here is what we have:", "हमारे पास यह है:", "Hamare paas yeh hai:")
        return f"{head}\n{rows}\n{tail}"

    def product_info(self, product: Product, lang: Language) -> str:
        description = product.description_hi if lang == "hi" else product.description
        if len(product.variants) > 1:
            options = "\n".join(f"- {v.label}: {inr(v.price)}" for v in product.variants)
            price = _pick(lang, "Options:", "विकल्प:", "Options:") + f"\n{options}"
        else:
            price = _pick(lang, "Price: ", "कीमत: ", "Price: ") + inr(product.variants[0].price)
        delivery = _pick(
            lang,
            f"Delivery: {product.delivery_days} working days.",
            f"डिलीवरी: {product.delivery_days} कार्य दिवस।",
            f"Delivery: {product.delivery_days} working days.",
        )
        ask = _pick(
            lang,
            "Would you like to order it? Tell me the size and quantity.",
            "क्या आप इसे ऑर्डर करना चाहेंगे? साइज़ और मात्रा बताएँ।",
            "Kya aap ise order karna chahenge? Size aur quantity bataiye.",
        )
        return f"{self._pname(product, lang)}\n{description}\n{price}\n{delivery}\n{ask}"

    def choose_product(self, options: list[Product], lang: Language) -> str:
        rows = "\n".join(
            f"{i}. {self._pname(p, lang)} - {inr(p.lowest_price)}"
            for i, p in enumerate(options, 1)
        )
        head = _pick(
            lang,
            "Which one do you mean? Reply with the number.",
            "आपका मतलब कौन सा है? नंबर भेजें।",
            "Aapka matlab kaun sa hai? Number bhejein.",
        )
        return f"{head}\n{rows}"

    def image_matches(self, options: list[Product], exact_sample: bool, lang: Language) -> str:
        rows = "\n".join(
            f"{i}. {self._pname(product, lang)} - {inr(product.lowest_price)} [{product.id}]"
            for i, product in enumerate(options, 1)
        )
        head = _pick(
            lang,
            "This exact synthetic sample image matches a catalogue item:"
            if exact_sample
            else "From the photo caption, these catalogue items may match:",
            "यह सिंथेटिक सैंपल इमेज कैटलॉग के इस सामान से मेल खाती है:"
            if exact_sample
            else "फ़ोटो के कैप्शन के आधार पर ये सामान मेल खा सकते हैं:",
            "Yeh synthetic sample image catalogue ke is item se match karti hai:"
            if exact_sample
            else "Photo caption ke hisaab se yeh items match ho sakte hain:",
        )
        tail = _pick(
            lang,
            "Reply with a number for details, or say which number you want to order.",
            "विवरण के लिए नंबर भेजें, या बताएं कौन सा सामान ऑर्डर करना है।",
            "Details ke liye number bhejein, ya bataiye kaunsa item order karna hai.",
        )
        return f"{head}\n{rows}\n{tail}"

    def image_not_matched(self, lang: Language) -> str:
        return _pick(
            lang,
            "I couldn't match this photo to an exact synthetic catalogue sample. This offline demo "
            "doesn't recognize arbitrary photos yet. Please describe the product or send its name.",
            "यह फ़ोटो किसी सिंथेटिक कैटलॉग सैंपल से नहीं मिली। यह ऑफ़लाइन डेमो अभी अन्य फ़ोटो पहचान "
            "नहीं सकता। कृपया सामान का नाम या विवरण भेजें।",
            "Yeh photo exact synthetic catalogue sample se match nahi hui. Offline demo abhi random "
            "photos nahi pehchanta. Kripya product ka naam ya description bhejein.",
        )

    def choose_variant(self, product: Product, lang: Language) -> str:
        rows = "\n".join(
            f"{i}. {v.label} - {inr(v.price)}" for i, v in enumerate(product.variants, 1)
        )
        name = self._pname(product, lang)
        head = _pick(
            lang,
            f"Which size would you like for {name}? Reply with the number.",
            f"{name} के लिए कौन सा साइज़ चाहिए? नंबर भेजें।",
            f"{name} ke liye kaun sa size chahiye? Number bhejein.",
        )
        return f"{head}\n{rows}"

    def invalid_option(self, count: int, lang: Language) -> str:
        return _pick(
            lang,
            f"Please reply with a number from 1 to {count}.",
            f"कृपया 1 से {count} के बीच का नंबर भेजें।",
            f"Kripya 1 se {count} ke beech ka number bhejein.",
        )

    def option_unavailable(self, lang: Language) -> str:
        return _pick(
            lang,
            "That option is no longer listed in our catalogue.",
            "वह विकल्प अब हमारे कैटलॉग में नहीं है।",
            "Woh option ab hamare catalogue mein nahi hai.",
        )

    def added(
        self, product: Product, variant: Variant, qty: int, cart: Order, lang: Language
    ) -> str:
        t = self._shipping_totals(cart)
        what = self._variant_text(product, variant, lang)
        return _pick(
            lang,
            f"Added {qty} x {what} - {inr(variant.price * qty)}. Cart subtotal: {inr(t.subtotal)}.",
            f"{qty} x {what} जोड़ दिया - {inr(variant.price * qty)}। कार्ट का सबटोटल: {inr(t.subtotal)}।",
            f"{qty} x {what} add kar diya - {inr(variant.price * qty)}. Cart subtotal: {inr(t.subtotal)}.",
        )

    def low_stock(self, product: Product, variant: Variant, available: int, lang: Language) -> str:
        what = self._variant_text(product, variant, lang)
        if available <= 0:
            return _pick(
                lang,
                f"Sorry, I can't add any more of {what}.",
                f"माफ़ कीजिए, {what} और नहीं जोड़ सकता।",
                f"Sorry, {what} aur add nahi kar sakta.",
            )
        return _pick(
            lang,
            f"Sorry, I can add at most {available} more of {what}. How many would you like?",
            f"माफ़ कीजिए, {what} अधिकतम {available} और जोड़ सकता हूँ। आपको कितने चाहिए?",
            f"Sorry, {what} maximum {available} aur add kar sakta hoon. Aapko kitne chahiye?",
        )

    def which_product(self, lang: Language) -> str:
        return _pick(
            lang,
            "Which product would you like? Tell me its name, or say 'catalogue' to see everything.",
            "आपको कौन सा प्रोडक्ट चाहिए? उसका नाम बताएँ, या सब देखने के लिए 'कैटलॉग' लिखें।",
            "Aapko kaun sa product chahiye? Naam bataiye, ya sab dekhne ke liye 'catalogue' likhein.",
        )

    def removed(self, count: int, lang: Language) -> str:
        if count:
            return _pick(lang, "Removed it from your cart.", "इसे आपके कार्ट से हटा दिया।",
                         "Ise aapke cart se hata diya.")  # fmt: skip
        return _pick(
            lang,
            "That item isn't in your cart.",
            "यह आइटम आपके कार्ट में नहीं है।",
            "Yeh item aapke cart mein nahi hai.",
        )

    def cart_empty(self, lang: Language) -> str:
        return _pick(lang, "Your cart is empty.", "आपका कार्ट खाली है।", "Aapka cart khaali hai.")

    def _shipping_totals(self, order: Order) -> Totals:
        shipping = self._c.shipping
        return order_totals(order, shipping.free_above, shipping.fee)

    def summary(self, order: Order, name: str | None, address: str | None, pincode: str | None,
                lang: Language) -> str:  # fmt: skip
        t = self._shipping_totals(order)
        rows = "\n".join(
            f"- {line.quantity} x {self._line_name(line, lang)} - {inr(line.amount)}"
            for line in order.lines
        )
        free = _pick(lang, "Free", "मुफ़्त", "Free")
        delivery = free if t.shipping == 0 else inr(t.shipping)
        discount = ""
        if t.discount:
            who, pct = order.deal_by or "", order.discount_pct
            discount = "\n" + _pick(
                lang,
                f"Discount agreed with {who} ({pct}%): -{inr(t.discount)}",
                f"{who} के साथ तय छूट ({pct}%): -{inr(t.discount)}",
                f"{who} ke saath tay discount ({pct}%): -{inr(t.discount)}",
            )
        labels = _pick(
            lang,
            f"Subtotal: {inr(t.subtotal)}{discount}\nDelivery: {delivery}\nTotal: {inr(t.total)} (pay on delivery)",
            f"सबटोटल: {inr(t.subtotal)}{discount}\nडिलीवरी: {delivery}\nकुल: {inr(t.total)} (डिलीवरी पर भुगतान)",
            f"Subtotal: {inr(t.subtotal)}{discount}\nDelivery: {delivery}\nTotal: {inr(t.total)} (delivery par payment)",
        )
        head = _pick(lang, "Your order:", "आपका ऑर्डर:", "Aapka order:")
        text = f"{head}\n{rows}\n{labels}"
        if name and address and pincode:
            to = _pick(lang, "Deliver to", "डिलीवरी पता", "Deliver to")
            place = address if pincode in address else f"{address} - {pincode}"
            text += f"\n{to}: {name}, {place}"
        return text

    def ask_name(self, lang: Language) -> str:
        return _pick(
            lang,
            "To place the order, may I have your name?",
            "ऑर्डर देने के लिए, कृपया अपना नाम बताएँ।",
            "Order dene ke liye, kripya apna naam bataiye.",
        )

    def ask_address(self, name: str, lang: Language) -> str:
        return _pick(
            lang,
            f"Thanks {name}! Please share your full delivery address with the 6-digit pincode.",
            f"धन्यवाद {name}! कृपया 6 अंकों के पिनकोड के साथ अपना पूरा डिलीवरी पता भेजें।",
            f"Thanks {name}! Kripya 6 digit pincode ke saath apna poora delivery address bhejein.",
        )

    def ask_pincode(self, lang: Language) -> str:
        return _pick(
            lang,
            "I still need your 6-digit pincode.",
            "मुझे आपका 6 अंकों का पिनकोड भी चाहिए।",
            "Mujhe aapka 6 digit pincode bhi chahiye.",
        )

    def ask_confirm(self, lang: Language) -> str:
        return _pick(
            lang,
            "Reply YES to confirm this order, or tell me what to change.",
            "इस ऑर्डर की पुष्टि के लिए 'हाँ' लिखें, या बताएँ क्या बदलना है।",
            "Is order ko confirm karne ke liye 'haan' likhein, ya bataiye kya badalna hai.",
        )

    def confirmed(self, order: Order, name: str, lang: Language) -> str:
        t = self._shipping_totals(order)
        days = self._delivery_window(order)
        return _pick(
            lang,
            f"Thank you, {name}! Your order {order.number} is confirmed. Total {inr(t.total)}, to be "
            f"paid on delivery. Estimated delivery: {days} working days.",
            f"धन्यवाद, {name}! आपका ऑर्डर {order.number} कन्फर्म हो गया है। कुल {inr(t.total)}, "
            f"डिलीवरी पर भुगतान करना है। अनुमानित डिलीवरी: {days} कार्य दिवस।",
            f"Thank you, {name}! Aapka order {order.number} confirm ho gaya hai. Total {inr(t.total)}, "
            f"delivery par payment karna hai. Estimated delivery: {days} working days.",
        )

    def _delivery_window(self, order: Order) -> str:
        low, high = [], []
        for line in order.lines:
            product = self._c.get(line.product_id)
            if product:
                a, _, b = product.delivery_days.partition("-")
                low.append(int(a))
                high.append(int(b or a))
        return f"{max(low, default=4)}-{max(high, default=7)}"

    def nothing_to_confirm(self, lang: Language) -> str:
        return _pick(
            lang,
            "There is nothing to confirm yet.",
            "अभी पुष्टि करने के लिए कुछ नहीं है।",
            "Abhi confirm karne ke liye kuch nahi hai.",
        )

    def ask_change(self, lang: Language) -> str:
        return _pick(
            lang,
            "No problem. What would you like to change: the items, your name or the address?",
            "कोई बात नहीं। आप क्या बदलना चाहेंगे: आइटम, नाम या पता?",
            "Koi baat nahi. Aap kya badalna chahenge: items, naam ya address?",
        )

    def declined(self, lang: Language) -> str:
        return _pick(
            lang,
            "Okay. Let me know whenever you'd like help.",
            "ठीक है। जब भी मदद चाहिए, बताइए।",
            "Theek hai. Jab bhi madad chahiye, bataiye.",
        )

    def ask_new(self, field: Field, lang: Language) -> str:
        if field == "name":
            return _pick(lang, "Sure. What name should I use?", "ज़रूर। मैं कौन सा नाम लिखूँ?",
                         "Zaroor. Main kaun sa naam likhoon?")  # fmt: skip
        return _pick(
            lang,
            "Sure. Please send the new delivery address with the 6-digit pincode.",
            "ज़रूर। कृपया 6 अंकों के पिनकोड के साथ नया डिलीवरी पता भेजें।",
            "Zaroor. Kripya 6 digit pincode ke saath naya delivery address bhejein.",
        )

    def cancelled(self, lang: Language) -> str:
        return _pick(
            lang,
            "I've cleared your cart. Tell me when you'd like to start again.",
            "मैंने आपका कार्ट खाली कर दिया है। दोबारा शुरू करना हो तो बताइए।",
            "Maine aapka cart khaali kar diya hai. Dobara shuru karna ho to bataiye.",
        )

    def policy(self, topic: Topic, lang: Language) -> str:
        return self._p.policies[topic][lang]

    def delivery(
        self, cart: Order | None, product: Product | None, city: str | None, lang: Language
    ) -> str:
        if cart and cart.lines:
            totals = self._shipping_totals(cart)
            days = self._delivery_window(cart)
            cost = inr(totals.shipping) if totals.shipping else _pick(lang, "free", "मुफ़्त", "free")
            answer = _pick(
                lang,
                f"Delivery for your cart is {cost}. Estimated time: {days} working days.",
                f"आपकी डिलीवरी {cost} है। अनुमानित समय: {days} कार्य दिवस।",
                f"Aapki delivery {cost} hai. Estimate: {days} working days.",
            )
        elif product:
            days = product.delivery_days
            answer = _pick(
                lang,
                f"Estimated delivery: {days} working days. The fee depends on your cart total.",
                f"अनुमानित डिलीवरी: {days} कार्य दिवस। शुल्क कार्ट के कुल पर निर्भर है।",
                f"Delivery estimate: {days} working days. Charge cart total par depend karta hai.",
            )
        else:
            answer = self.policy("delivery", lang)
        return f"{city}: {answer}" if city else answer

    def deadline(self, when: str, offer: bool, lang: Language) -> str:
        note = _pick(
            lang,
            f"I can't guarantee that delivery deadline ({when}).",
            f"इस समय सीमा ({when}) में डिलीवरी की गारंटी नहीं दे सकता।",
            f"Is deadline ({when}) tak delivery guarantee nahi kar sakta.",
        )
        if not offer:
            return note
        return note + " " + _pick(
            lang,
            "Would you like a person to check faster delivery? Reply YES for help or NO to continue with standard delivery.",
            "क्या टीम जल्दी डिलीवरी की जाँच करे? मदद के लिए हाँ या सामान्य डिलीवरी के लिए नहीं लिखें।",
            "Team se faster delivery check karvaun? Help ke liye YES, standard delivery ke liye NO.",
        )

    def verify_destination(self, city: str, pin: str, lang: Language) -> str:
        return _pick(
            lang,
            f"I can't verify that {pin} matches {city}. Please send the full address including house, street, city and PIN together.",
            f"{city} के लिए {pin} की पुष्टि नहीं हुई। मकान, गली, शहर और पिन एक साथ भेजें।",
            f"{city} ke liye {pin} verify nahi hua. House, street, city aur PIN ek saath bhejein.",
        )

    def name_received(self, name: str, lang: Language) -> str:
        return _pick(lang, f"Thanks, {name}!", f"धन्यवाद, {name}!", f"Shukriya, {name}!")

    def name_check(self, name: str, lang: Language) -> str:
        return _pick(
            lang, f"I have your name as {name}. Is that correct?",
            f"आपका नाम {name} लिखा है। क्या यह सही है?",
            f"Maine naam {name} likha hai. Kya ye sahi hai?",
        )

    def abuse(self, lang: Language) -> str:
        return _pick(
            lang,
            "I'm here to help, so please keep our conversation respectful. "
            "I'm connecting you with a member of our team to assist further.",
            "मैं आपकी मदद के लिए हूँ, कृपया बातचीत शालीन रखें। "
            "आगे की सहायता के लिए मैं आपको हमारी टीम के सदस्य से जोड़ रहा हूँ।",
            "Main aapki madad ke liye hoon, kripya baat respectful rakhein. "
            "Aage ki madad ke liye main aapko hamari team ke member se connect kar raha hoon.",
        )

    def identity(self, lang: Language) -> str:
        return (
            self.intro(lang)
            + " "
            + _pick(
                lang,
                "If you'd prefer to speak with a person from our team, just let me know.",
                "यदि आप हमारी टीम के किसी सदस्य से बात करना चाहते हैं, तो कृपया बताएँ।",
                "Agar aap hamari team ke kisi member se baat karna chahein, to bata dijiye.",
            )
        )

    def booked_orders(self, confirmed: list[Order], lang: Language) -> str:
        if not confirmed:
            return _pick(
                lang,
                "I don't see any confirmed orders on this number yet.",
                "इस नंबर पर अभी तक कोई कन्फर्म ऑर्डर नहीं दिख रहा है।",
                "Is number par abhi tak koi confirmed order nahi dikh raha hai.",
            )
        lines = []
        for order in confirmed:
            num = order.number or f"ORD-{order.id:05d}"
            total = inr(self._shipping_totals(order).total)
            items = ", ".join(f"{line.quantity} x {self._line_name(line, lang)}" for line in order.lines)
            lines.append(f"- {num}: {items} — {total} ({order.status})")
        head = _pick(
            lang,
            "Here are your confirmed orders:",
            "आपके कन्फर्म ऑर्डर यहाँ हैं:",
            "Aapke confirmed orders yahan hain:",
        )
        return f"{head}\n" + "\n".join(lines)

    def handover_routed(self, staff: str, lang: Language) -> str:
        return _pick(
            lang,
            f"I've connected you with {staff} from our team, who will reply here on WhatsApp shortly.",
            f"मैंने आपको हमारी टीम से {staff} के साथ जोड़ दिया है, वे जल्द ही यहाँ WhatsApp पर जवाब देंगे।",
            f"Maine aapko hamari team se {staff} ke saath connect kar diya hai, woh jald hi yahan WhatsApp par reply karenge.",
        )

    def handover_unavailable(self, lang: Language) -> str:
        return _pick(
            lang,
            "Our sales team and manager are not available right now, so I'll continue helping you here and they'll follow up as soon as they're back.",
            "हमारी सेल्स टीम और मैनेजर अभी उपलब्ध नहीं हैं, इसलिए मैं यहाँ आपकी मदद जारी रखूँगा और वे लौटते ही संपर्क करेंगे।",
            "Hamari sales team aur manager abhi available nahi hain, isliye main yahan aapki madad continue karunga aur woh wapas aate hi contact karenge.",
        )

    def closed(self, lang: Language) -> str:
        return self._p.hours.closed_message.get(lang) or _pick(
            lang,
            "Our team is not available right now. I can still help you, and a person will "
            "follow up during working hours if needed.",
            "हमारी टीम अभी उपलब्ध नहीं है। मैं फिर भी आपकी मदद कर सकता हूँ, और ज़रूरत हो तो काम के "
            "समय में कोई सदस्य संपर्क करेगा।",
            "Hamari team abhi available nahi hai. Main phir bhi aapki madad kar sakta hoon, aur "
            "zaroorat ho to working hours mein team contact karegi.",
        )

    def high_value(self, lang: Language) -> str:
        return _pick(
            lang,
            "A member of our team will also call you to help with this order.",
            "इस ऑर्डर में मदद के लिए हमारी टीम का एक सदस्य आपसे फ़ोन पर भी बात करेगा।",
            "Is order mein madad ke liye hamari team ka ek member aapko call bhi karega.",
        )

    def human(self, lang: Language) -> str:
        h = self._p.handover
        text = h.message.get(lang) or (
            _pick(
                lang,
                "I've asked a member of our team to call you back shortly.",
                "मैंने हमारी टीम के एक सदस्य से कहा है कि वे जल्द ही आपको वापस कॉल करें।",
                "Maine hamari team ke ek member se kaha hai ki woh jald hi aapko call back karein.",
            )
            if self._channel == "voice"
            else self._human_default(lang)
        )
        if h.contact_phone:
            text += _pick(
                lang,
                f" You can also call us on {h.contact_phone}.",
                f" आप हमें {h.contact_phone} पर कॉल भी कर सकते हैं।",
                f" Aap hamein {h.contact_phone} par call bhi kar sakte hain.",
            )
        return text

    def _human_default(self, lang: Language) -> str:
        return _pick(
            lang,
            "I've asked a member of our team to contact you here on WhatsApp shortly.",
            "मैंने हमारी टीम के एक सदस्य से कहा है कि वे जल्द ही आपसे WhatsApp पर संपर्क करें।",
            "Maine hamari team ke ek member se kaha hai ki woh jald hi aapse WhatsApp par contact karein.",
        )

    def thanks(self, lang: Language) -> str:
        return _pick(
            lang,
            "You're welcome! Message me any time.",
            "आपका स्वागत है! कभी भी संदेश भेजिए।",
            "Aapka swagat hai! Kabhi bhi message kijiye.",
        )

    def hold_note(self, lang: Language) -> str:
        return _pick(
            lang,
            "A member of our team will reply here shortly.",
            "हमारी टीम का एक सदस्य जल्द ही यहाँ जवाब देगा।",
            "Hamari team ka ek member jald hi yahan reply karega.",
        )

    def hold_selling(self, lang: Language) -> str:
        return _pick(
            lang,
            "Noted. A member of our team will take this forward with you here shortly. "
            "Meanwhile I can answer questions about our products, delivery, returns or payment.",
            "नोट कर लिया। हमारी टीम का एक सदस्य जल्द ही यहाँ आपके साथ इसे आगे बढ़ाएगा। तब तक मैं "
            "प्रोडक्ट, डिलीवरी, रिटर्न या पेमेंट से जुड़े सवालों के जवाब दे सकता हूँ।",
            "Note kar liya. Hamari team ka ek member jald hi yahan aapke saath ise aage badhayega. "
            "Tab tak main products, delivery, returns ya payment ke sawaalon ke jawab de sakta hoon.",
        )

    def cover(self, reason: str, staff: str, back: str | None, lang: Language) -> str:
        """Said once when the agent steps in for a salesperson who owns the chat."""
        me = _pick(
            lang,
            "I'm the AI assistant and I'll help you meanwhile. I can see your conversation so far.",
            "मैं AI असिस्टेंट हूँ और तब तक आपकी मदद करूँगा। मैं अब तक की आपकी बातचीत देख सकता हूँ।",
            "Main AI assistant hoon aur tab tak aapki madad karunga. Main ab tak ki aapki baatcheet "
            "dekh sakta hoon.",
        )
        if reason == "meeting":
            first = _pick(
                lang,
                f"{staff} from our team is in a meeting right now.",
                f"हमारी टीम से {staff} अभी एक मीटिंग में हैं।",
                f"Hamari team se {staff} abhi ek meeting mein hain.",
            )
        elif reason == "off_hours":
            first = _pick(
                lang,
                f"{staff} from our team is away until {back}."
                if back
                else f"{staff} from our team is away right now.",
                f"हमारी टीम से {staff} {back} तक उपलब्ध नहीं हैं।"
                if back
                else f"हमारी टीम से {staff} अभी उपलब्ध नहीं हैं।",
                f"Hamari team se {staff} {back} tak available nahi hain."
                if back
                else f"Hamari team se {staff} abhi available nahi hain.",
            )
        elif reason == "idle":
            first = _pick(
                lang,
                f"Sorry for the wait. {staff} from our team hasn't been able to reply yet.",
                f"इंतज़ार के लिए माफ़ कीजिए। हमारी टीम से {staff} अभी जवाब नहीं दे पाए हैं।",
                f"Intezaar ke liye maaf kijiye. Hamari team se {staff} abhi reply nahi kar paaye.",
            )
        else:  # nobody picked up a request for a person in time
            return _pick(
                lang,
                "Our team hasn't been able to pick this up yet, so I'll keep helping you here. "
                "A team member will still follow up.",
                "हमारी टीम अभी तक इसे नहीं देख पाई है, इसलिए मैं यहाँ आपकी मदद करता रहूँगा। टीम का "
                "एक सदस्य फिर भी संपर्क करेगा।",
                "Hamari team abhi tak ise nahi dekh paayi, isliye main yahan aapki madad karta "
                "rahunga. Team ka ek member phir bhi contact karega.",
            )
        return f"{first} {me}"

    @staticmethod
    def _until(back: str | None, lang: Language) -> str:
        if not back:
            return ""
        return _pick(lang, f" (back at {back})", f" ({back} पर वापस)", f" ({back} par wapas)")

    def defer(self, staff: str | None, back: str | None, lang: Language) -> str:
        """A question the agent has no approved answer for, while a person is involved."""
        who = staff or _pick(lang, "our team", "हमारी टीम", "hamari team")
        when = self._until(back, lang)
        return _pick(
            lang,
            f"I've noted this for {who}{when}, who will confirm it with you here. Meanwhile I can "
            "help with products, delivery, returns or payment.",
            f"मैंने इसे {who}{when} के लिए नोट कर लिया है, वे यहीं आपसे इसकी पुष्टि करेंगे। तब तक मैं "
            "प्रोडक्ट, डिलीवरी, रिटर्न या पेमेंट में मदद कर सकता हूँ।",
            f"Maine ise {who}{when} ke liye note kar liya hai, woh yahin aapse confirm karenge. Tab "
            "tak main products, delivery, returns ya payment mein madad kar sakta hoon.",
        )

    def cover_ready(self, staff: str, back: str | None, lang: Language) -> str:
        """Instead of asking for YES while covering: the salesperson finishes the sale."""
        when = self._until(back, lang)
        return _pick(
            lang,
            f"Everything is ready. {staff}{when} will confirm this order with you here.",
            f"सब तैयार है। {staff}{when} यहीं आपके साथ इस ऑर्डर की पुष्टि करेंगे।",
            f"Sab ready hai. {staff}{when} yahin aapke saath is order ko confirm karenge.",
        )

    def cover_confirm(self, staff: str, back: str | None, lang: Language) -> str:
        when = self._until(back, lang)
        return _pick(
            lang,
            f"Thank you! I've told {staff}{when} that you'd like to go ahead. They will confirm "
            "the order with you here.",
            f"धन्यवाद! मैंने {staff}{when} को बता दिया है कि आप ऑर्डर करना चाहते हैं। वे यहीं आपके "
            "साथ ऑर्डर की पुष्टि करेंगे।",
            f"Thank you! Maine {staff}{when} ko bata diya hai ki aap order karna chahte hain. Woh "
            "yahin aapke saath order confirm karenge.",
        )

    def deal_terms(self, order: Order, lang: Language) -> str:
        """The deal a salesperson recorded, restated when the customer asks about price."""
        who = order.deal_by or ""
        head = _pick(
            lang,
            f"Here is what {who} agreed with you:",
            f"{who} ने आपके साथ यह तय किया है:",
            f"{who} ne aapke saath yeh tay kiya hai:",
        )
        return f"{head}\n{self.summary(order, None, None, None, lang).split(chr(10), 1)[1]}"

    def chat_offer(self, staff: str, quote: str, back: str | None, lang: Language) -> str:
        """A discount the salesperson wrote in chat but did not record: repeated word for word.
        The agent works out no price from it; the salesperson confirms the final amount."""
        when = self._until(back, lang)
        return _pick(
            lang,
            f'{staff} wrote to you earlier: "{quote}"\n{staff}{when} will confirm the final '
            "amount with you here.",
            f'{staff} ने आपको पहले लिखा था: "{quote}"\n{staff}{when} यहीं आपके साथ अंतिम राशि की '
            "पुष्टि करेंगे।",
            f'{staff} ne aapko pehle likha tha: "{quote}"\n{staff}{when} yahin aapke saath final '
            "amount confirm karenge.",
        )

    def deal_locked(self, staff: str, back: str | None, lang: Language) -> str:
        when = self._until(back, lang)
        return _pick(
            lang,
            f"This order is at the price {staff} agreed with you, so I can't change it myself. "
            f"I've asked {staff}{when} to update it with you here.",
            f"यह ऑर्डर {staff} के साथ तय कीमत पर है, इसलिए मैं इसे खुद नहीं बदल सकता। मैंने "
            f"{staff}{when} से यहीं इसे अपडेट करने को कहा है।",
            f"Yeh order {staff} ke saath tay price par hai, isliye main ise khud nahi badal sakta. "
            f"Maine {staff}{when} se yahin ise update karne ko kaha hai.",
        )

    def bulk(self, quantity: int, what: str, staff: str | None, lang: Language) -> str:
        who = staff or _pick(lang, "a member of our team", "हमारी टीम के एक सदस्य",
                             "hamari team ke ek member")  # fmt: skip
        return _pick(
            lang,
            f"{quantity} x {what} is a bulk order, so I've asked {who} to help you with it "
            "here, including the best price.",
            f"{quantity} x {what} बल्क ऑर्डर है, इसलिए मैंने {who} से यहीं आपकी मदद करने को कहा "
            "है, सबसे अच्छी कीमत के साथ।",
            f"{quantity} x {what} bulk order hai, isliye maine {who} se yahin aapki madad karne ko "
            "kaha hai, best price ke saath.",
        )

    def variant_text(self, product: Product, variant: Variant, lang: Language) -> str:
        return self._variant_text(product, variant, lang)

    def fallback(self, lang: Language) -> str:
        return _pick(
            lang,
            "Sorry, I didn't quite get that. I can show products, answer questions about delivery, "
            "returns and payment, or help you place an order.",
            "माफ़ कीजिए, मैं समझ नहीं पाया। मैं प्रोडक्ट दिखा सकता हूँ, डिलीवरी, रिटर्न और भुगतान के "
            "सवालों के जवाब दे सकता हूँ, या ऑर्डर देने में मदद कर सकता हूँ।",
            "Sorry, main samajh nahi paaya. Main products dikha sakta hoon, delivery, return aur "
            "payment ke sawaalon ke jawab de sakta hoon, ya order dene mein madad kar sakta hoon.",
        )

    def opt_out(self, lang: Language) -> str:
        return _pick(
            lang,
            "Understood. We won't send you any more reminders. You can still message us any time, and send START if you'd like reminders again.",
            "ठीक है। हम आपको अब रिमाइंडर नहीं भेजेंगे। आप कभी भी हमें संदेश भेज सकते हैं, और रिमाइंडर दोबारा चाहिए तो START लिखें।",
            "Theek hai. Hum aapko ab reminder nahi bhejenge. Aap kabhi bhi hamein message kar sakte hain, aur reminder dobara chahiye to START likhein.",
        )

    def opt_in(self, lang: Language) -> str:
        return _pick(
            lang,
            "Done. You'll get order reminders from us again. Reply STOP any time to stop them.",
            "हो गया। आपको हमसे ऑर्डर रिमाइंडर फिर मिलेंगे। रोकने के लिए कभी भी STOP लिखें।",
            "Ho gaya. Aapko hamse order reminder phir milenge. Rokne ke liye kabhi bhi STOP likhein.",
        )

    def followup_params(
        self, order: Order, name: str | None, lang: Language
    ) -> tuple[str, str, str]:
        """The three values of the cart_reminder template: who, what is in the cart, how much."""
        items = self._line_name(order.lines[0], lang)
        extra = len(order.lines) - 1
        if extra:
            items += _pick(lang, f" and {extra} more", f" और {extra} और", f" aur {extra} aur")
        who = name or _pick(lang, "there", "जी", "ji")
        return who, items, inr(self._shipping_totals(order).subtotal)

    def followup(
        self,
        order: Order,
        name: str | None,
        has_address: bool,
        has_pincode: bool,
        step: str,
        stage: int,
        lang: Language,
    ) -> str:
        """A reminder about an open cart, ending with the one thing needed to finish the order."""
        b = self._p.name
        subtotal = inr(self._shipping_totals(order).subtotal)
        items = self._line_name(order.lines[0], lang)
        extra = len(order.lines) - 1
        if extra:
            items += _pick(lang, f" and {extra} more", f" और {extra} और", f" aur {extra} aur")
        hello = f" {name}" if name else ""
        if stage <= 1:
            head = _pick(
                lang,
                f"{b} (AI assistant): Hi{hello}, you left {items} in your cart ({subtotal}).",
                f"{b} (AI असिस्टेंट): नमस्ते{hello}, आपके कार्ट में {items} रह गया है ({subtotal})।",
                f"{b} (AI assistant): Namaste{hello}, aapke cart mein {items} reh gaya hai ({subtotal}).",
            )
        else:
            head = _pick(
                lang,
                f"{b} (AI assistant): Just checking in. {items} ({subtotal}) is still in your cart.",
                f"{b} (AI असिस्टेंट): बस याद दिला रहे हैं। {items} ({subtotal}) अभी भी आपके कार्ट में है।",
                f"{b} (AI assistant): Bas yaad dila rahe hain. {items} ({subtotal}) abhi bhi aapke cart mein hai.",
            )
        if step == "collecting_name":
            ask = self.ask_name(lang)
        elif step == "collecting_address":
            ask = (
                self.ask_pincode(lang)
                if has_address and not has_pincode
                else self.ask_address(name or "", lang)
            )
        elif step == "awaiting_confirmation":
            ask = self.ask_confirm(lang)
        else:
            ask = self.ask_change(lang)
        stop = _pick(
            lang,
            "Reply STOP to stop these reminders.",
            "ये रिमाइंडर बंद करने के लिए STOP लिखें।",
            "Ye reminder band karne ke liye STOP likhein.",
        )
        return f"{head}\n{ask}\n{stop}"

    def unsupported(self, lang: Language) -> str:
        return _pick(
            lang,
            "Sorry, I can only read text messages for now. Please type your message.",
            "माफ़ कीजिए, अभी मैं सिर्फ़ टेक्स्ट संदेश पढ़ सकता हूँ। कृपया अपना संदेश लिखकर भेजें।",
            "Sorry, abhi main sirf text message padh sakta hoon. Kripya apna message likhkar bhejein.",
        )
