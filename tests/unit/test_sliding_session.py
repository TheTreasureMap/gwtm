"""A login token is renewed once it is REFRESH_AFTER old, so sessions expire only when idle."""

from datetime import timedelta

import jwt

from server.auth.auth import REFRESH_AFTER, create_access_token, refreshed_token
from server.config import settings
from server.utils.tokens import decode_reset_token, generate_reset_token

LIFETIME = timedelta(minutes=settings.JWT_ACCESS_TOKEN_EXPIRE_MINUTES)
CLAIMS = {"sub": "7", "username": "u", "email": "u@example.org", "pwf": "0123456789abcdef"}


def bearer(age):
    return "Bearer " + create_access_token(CLAIMS, expires_delta=LIFETIME - age)


def test_fresh_token_is_left_alone():
    assert refreshed_token(bearer(timedelta(minutes=1))) is None


def test_old_token_is_renewed_with_same_claims_and_full_lifetime():
    renewed = refreshed_token(bearer(REFRESH_AFTER + timedelta(minutes=1)))
    payload = jwt.decode(renewed, settings.JWT_SECRET_KEY, algorithms=[settings.JWT_ALGORITHM])
    assert {k: payload[k] for k in CLAIMS} == CLAIMS
    assert refreshed_token("Bearer " + renewed) is None


def test_expired_api_token_and_missing_headers_are_ignored():
    assert refreshed_token(bearer(LIFETIME + timedelta(minutes=1))) is None
    assert refreshed_token("Bearer test_token_user_002") is None
    assert refreshed_token(None) is None
    assert refreshed_token("Basic abc") is None


def test_login_token_without_password_fingerprint_is_not_renewed():
    claims = {k: v for k, v in CLAIMS.items() if k != "pwf"}
    old = create_access_token(claims, expires_delta=LIFETIME - REFRESH_AFTER * 2)
    assert refreshed_token("Bearer " + old) is None


def test_email_link_tokens_keep_their_expiry():
    reset = generate_reset_token(7, "hash")
    decode_reset_token(reset)  # a valid reset token
    assert refreshed_token("Bearer " + reset) is None
