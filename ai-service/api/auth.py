from __future__ import annotations

import logging
import os

import jwt
from fastapi import Header, HTTPException

logger = logging.getLogger(__name__)

# Must match backend/src/lib/advisor-tool-jwt.ts. Separate audiences stop an
# analytics token from being replayed as a user's advisor token.
ISSUER = "wealthlens-backend"
ADVISOR_AUDIENCE = "wealthlens-ai-service"
ANALYTICS_AUDIENCE = "wealthlens-analytics"
MIN_SECRET_LENGTH = 32


def verify_backend_token(token: str, audience: str) -> str:
    """Return the token's subject, or raise if the backend did not sign it."""
    secret = os.getenv("ADVISOR_TOOL_SECRET", "")

    if len(secret) < MIN_SECRET_LENGTH:
        logger.error("ADVISOR_TOOL_SECRET is missing or too short; rejecting backend requests")
        raise HTTPException(status_code=503, detail="service authentication is not configured")

    try:
        claims = jwt.decode(
            token,
            secret,
            algorithms=["HS256"],
            issuer=ISSUER,
            audience=audience,
            leeway=10,
            options={"require": ["exp", "sub", "iss", "aud"]},
        )
    except jwt.InvalidTokenError as error:
        raise HTTPException(status_code=401, detail="invalid backend token") from error

    return claims["sub"]


def require_analytics_token(authorization: str = Header(default="")) -> None:
    verify_backend_token(authorization.removeprefix("Bearer "), ANALYTICS_AUDIENCE)
