from __future__ import annotations

from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.datastructures import Headers
from starlette.types import Receive, Scope, Send


class ApiOriginMiddleware(CORSMiddleware):
    """Apply the same browser origin policy to WebSockets and simple form posts."""

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] in {"http", "websocket"} and scope["path"].startswith("/api/"):
            headers = Headers(scope=scope)
            origin = headers.get("origin")
            host = headers.get("host")
            if origin and origin not in {f"https://{host}", f"http://{host}"} and not self.is_allowed_origin(origin):
                if scope["type"] == "websocket":
                    await send({"type": "websocket.close", "code": 1008})
                else:
                    await JSONResponse({"detail": "该网页来源未获允许"}, status_code=403)(scope, receive, send)
                return
        await super().__call__(scope, receive, send)
