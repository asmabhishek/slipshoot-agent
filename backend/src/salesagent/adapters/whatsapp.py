from __future__ import annotations

from dataclasses import dataclass

import httpx

from salesagent.contact_policy import ApprovedAction


@dataclass(frozen=True)
class ProviderResult:
    ok: bool
    provider_message_id: str | None = None
    error: str | None = None
    retryable: bool = False


class WhatsAppAdapter:
    """Sends through the WhatsApp Cloud API ``/messages`` endpoint.

    Locally the base URL points at the simulator; for production only the URL and token change.
    """

    def __init__(
        self,
        base_url: str,
        phone_number_id: str,
        access_token: str,
        client: httpx.Client,
        api_version: str = "v23.0",
    ) -> None:
        self._url = f"{base_url.rstrip('/')}/{api_version}/{phone_number_id}/messages"
        self._headers = {"Authorization": f"Bearer {access_token}"}
        self._client = client

    def send_text(self, action: ApprovedAction) -> ProviderResult:
        payload = {
            "messaging_product": "whatsapp",
            "recipient_type": "individual",
            "to": action.to,
            "type": "text",
            "text": {"body": action.body},
        }
        try:
            response = self._client.post(self._url, json=payload, headers=self._headers)
        except httpx.HTTPError as exc:
            return ProviderResult(
                False, error=f"Network error: {type(exc).__name__}", retryable=True
            )
        if response.status_code == httpx.codes.OK:
            messages = response.json().get("messages") or [{}]
            return ProviderResult(True, provider_message_id=messages[0].get("id"))
        retryable = (
            response.status_code == httpx.codes.TOO_MANY_REQUESTS or response.status_code >= 500
        )
        try:
            error = response.json()["error"]
            detail = f"{error.get('message', 'Unknown error')} (code {error.get('code')})"
        except (ValueError, KeyError, AttributeError):
            detail = f"HTTP {response.status_code}"
        return ProviderResult(False, error=detail, retryable=retryable)
