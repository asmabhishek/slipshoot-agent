"""Provider adapters (WhatsApp, voice, email, calendar, ...). Imported only by the dispatcher.

Adapters are constructed in the composition root and injected into the dispatcher, so no other
module can import them, directly or indirectly.
"""
