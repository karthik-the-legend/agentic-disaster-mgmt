"""
tools/ssl_compat.py — make Python trust the OS certificate store.

Python's `ssl` module ships its own CA bundle (certifi) and ignores the
operating system's trust store. On machines behind a TLS-intercepting
proxy or antivirus (corporate networks, Kaspersky/ESET/BitDefender HTTPS
scanning), the interceptor's root CA is installed in the OS store — so
`curl` and browsers work fine, while every Python HTTPS call fails with
`CERTIFICATE_VERIFY_FAILED: unable to get local issuer certificate`.

That failure mode is particularly nasty here because `IncidentStore()` is
constructed at import time in api/main.py and needs to fetch the local
embedding model from huggingface.co — so the whole API fails to boot with
a stack trace that looks like an application bug rather than a machine
trust-store issue.

`truststore` redirects Python's TLS verification to the OS store, which
fixes this. Calling this function is a safe no-op when truststore isn't
installed or when the platform doesn't need it.
"""

import logging

logger = logging.getLogger(__name__)

_applied = False


def enable_system_cert_store() -> bool:
    """
    Route Python's SSL verification through the OS certificate store.
    Returns True if applied, False if unavailable (never raises — a
    failure here must not prevent the app from starting, since most
    environments don't need this at all).
    """
    global _applied
    if _applied:
        return True
    try:
        import truststore

        truststore.inject_into_ssl()
        _applied = True
        logger.debug("truststore enabled — using OS certificate store for TLS")
        return True
    except Exception as e:  # ImportError, or an unsupported platform
        logger.debug(f"truststore not applied ({e}) — using Python's bundled CA store")
        return False
