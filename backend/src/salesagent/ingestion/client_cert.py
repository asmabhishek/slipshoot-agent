"""Webhook sender authentication by mutual TLS (FR-CAP-10).

Azure Container Apps ingress terminates TLS and forwards the client certificate the sender
presented in ``X-Forwarded-Client-Cert`` (``Hash=..;Cert="PEM";Chain="PEM"``). Ingress replaces
any value a client sends itself, so the header can be trusted as what was presented. This module
checks it chains to the configured CA and names the expected sender.
"""

from __future__ import annotations

import base64
import binascii
import re
from dataclasses import dataclass
from datetime import datetime
from functools import lru_cache
from urllib.parse import unquote

from cryptography import x509
from cryptography.exceptions import InvalidSignature
from cryptography.x509.oid import NameOID

META_WEBHOOK_COMMON_NAME = "client.webhooks.fbclientcerts.com"
MAX_CHAIN = 3

_FIELD = re.compile(r'(\w+)=("(?:[^"\\]|\\.)*"|[^;]*)')
_PEM = re.compile(r"-----BEGIN CERTIFICATE-----(.*?)-----END CERTIFICATE-----", re.S)


class UntrustedClientCertificate(Exception):
    """The sender did not present a certificate issued to the expected name by the trusted CA."""


@dataclass(frozen=True)
class ClientCertPolicy:
    anchors: tuple[x509.Certificate, ...]
    common_name: str = META_WEBHOOK_COMMON_NAME


@lru_cache(maxsize=4)
def load_policy(ca_pem: str, common_name: str = META_WEBHOOK_COMMON_NAME) -> ClientCertPolicy:
    anchors = tuple(load_certificates(ca_pem))
    if not anchors:
        raise ValueError("No CA certificate found in the configured PEM")
    return ClientCertPolicy(anchors, common_name)


def load_certificates(pem: str) -> list[x509.Certificate]:
    """Reads PEM certificates, tolerating URL encoding and line breaks lost in a header."""
    text = unquote(pem) if "%" in pem else pem
    certificates = []
    for block in _PEM.findall(text):
        try:
            der = base64.b64decode("".join(block.split()), validate=True)
            certificates.append(x509.load_der_x509_certificate(der))
        except (binascii.Error, ValueError) as exc:
            raise UntrustedClientCertificate("Unreadable certificate") from exc
    return certificates


def _fields(header: str) -> dict[str, str]:
    fields: dict[str, str] = {}
    for key, value in _FIELD.findall(header):
        if value.startswith('"') and value.endswith('"'):
            value = value[1:-1].replace('\\"', '"')
        fields.setdefault(key.lower(), value)
    return fields


def verify_forwarded_client_cert(
    header: str | None, policy: ClientCertPolicy, now: datetime
) -> x509.Certificate:
    """Returns the verified sender certificate or raises UntrustedClientCertificate."""
    if not header:
        raise UntrustedClientCertificate("No client certificate")
    fields = _fields(header)
    leaves = load_certificates(fields.get("cert", ""))
    if len(leaves) != 1:
        raise UntrustedClientCertificate("No client certificate")
    leaf = leaves[0]
    names = leaf.subject.get_attributes_for_oid(NameOID.COMMON_NAME)
    if [n.value for n in names] != [policy.common_name]:
        raise UntrustedClientCertificate("Unexpected certificate name")
    _verify_chain(leaf, load_certificates(fields.get("chain", "")), policy, now)
    return leaf


def _verify_chain(
    leaf: x509.Certificate,
    intermediates: list[x509.Certificate],
    policy: ClientCertPolicy,
    now: datetime,
) -> None:
    current = leaf
    _check_validity(current, now)
    for _ in range(MAX_CHAIN + 1):
        anchor = _issuer(current, policy.anchors)
        if anchor is not None:
            _check_validity(anchor, now)
            return
        issuer = _issuer(current, intermediates)
        if issuer is None or not _is_ca(issuer):
            raise UntrustedClientCertificate("Certificate is not issued by the trusted CA")
        _check_validity(issuer, now)
        current = issuer
    raise UntrustedClientCertificate("Certificate chain is too long")


def _issuer(
    cert: x509.Certificate, candidates: tuple[x509.Certificate, ...] | list[x509.Certificate]
) -> x509.Certificate | None:
    for candidate in candidates:
        if candidate.subject != cert.issuer or candidate == cert:
            continue
        try:
            cert.verify_directly_issued_by(candidate)
        except (InvalidSignature, ValueError, TypeError):
            continue
        return candidate
    return None


def _is_ca(cert: x509.Certificate) -> bool:
    try:
        return bool(cert.extensions.get_extension_for_class(x509.BasicConstraints).value.ca)
    except x509.ExtensionNotFound:
        return False


def _check_validity(cert: x509.Certificate, now: datetime) -> None:
    if not cert.not_valid_before_utc <= now <= cert.not_valid_after_utc:
        raise UntrustedClientCertificate("Certificate is expired or not yet valid")
