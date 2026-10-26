import base64
import ipaddress
import socket
import urllib.parse
import urllib.request

from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse, RedirectResponse, JSONResponse
from fastapi.templating import Jinja2Templates

from .database import get_or_create_profile, update_avatar

router = APIRouter()
templates = Jinja2Templates(directory="app/templates")

BLOCKED_SCHEMES = ["file://"]


@router.get("/profile", response_class=HTMLResponse)
async def profile_page(request: Request):
    user = request.session.get("user")
    if not user:
        return RedirectResponse(url="/login")

    profile = get_or_create_profile(user["uid"])

    from app.database import get_products_by_user
    products = get_products_by_user(user["uid"])

    return templates.TemplateResponse("profile.html", {
        "request": request,
        "user": user,
        "profile": profile,
        "products": products,
        "avatar_preview_url": profile.avatar_url,
    })


@router.api_route("/profile/avatar", methods=["POST", "PUT", "PATCH"])
async def avatar_api(request: Request):
    user = request.session.get("user")
    if not user:
        return JSONResponse(
            {"status": "error", "message": "Sesión no válida."},
            status_code=401
        )

    avatar_url = await _extract_avatar_url(request)
    if not avatar_url:
        return JSONResponse(
            {"status": "error", "message": "Debes proporcionar una URL."},
            status_code=400
        )

    if _is_blocked_scheme(avatar_url):
        return JSONResponse(
            {"status": "error", "message": "Esquema de URL no permitido."},
            status_code=400
        )

    method = request.method.upper()

    if method == "POST":
        if _is_forbidden_target(avatar_url):
            return JSONResponse(
                {
                    "status": "error",
                    "message": "Destino no permitido por la política de validación remota."
                },
                status_code=400
            )

    try:
        data = _fetch_url(avatar_url)
        preview_b64 = base64.b64encode(data[:4096]).decode()

        update_avatar(user["uid"], avatar_url)

        return JSONResponse({
            "status": "ok",
            "message": "Foto de perfil actualizada correctamente.",
            "avatar_url": avatar_url,
            "preview_b64": preview_b64,
        })
    except Exception as e:
        return JSONResponse(
            {
                "status": "error",
                "message": f"No se pudo cargar el recurso: {str(e)[:160]}",
            },
            status_code=500
        )


async def _extract_avatar_url(request: Request) -> str:
    content_type = (request.headers.get("content-type") or "").lower()

    if "application/json" in content_type:
        try:
            body = await request.json()
            return str(body.get("avatar_url", "")).strip()
        except Exception:
            return ""

    if "application/x-www-form-urlencoded" in content_type or "multipart/form-data" in content_type:
        try:
            form = await request.form()
            return str(form.get("avatar_url", "")).strip()
        except Exception:
            return ""

    try:
        form = await request.form()
        return str(form.get("avatar_url", "")).strip()
    except Exception:
        return ""


def _is_blocked_scheme(url: str) -> bool:
    lowered = url.lower()
    return any(lowered.startswith(blocked) for blocked in BLOCKED_SCHEMES)


def _is_forbidden_target(url: str) -> bool:
    try:
        parsed = urllib.parse.urlparse(url)
        host = parsed.hostname

        if not host:
            return True

        host_lower = host.lower()
        if host_lower in {"localhost", "localhost.localdomain"}:
            return True

        if host_lower.endswith(".localhost"):
            return True

        try:
            ip = ipaddress.ip_address(host)
            return _is_bad_ip(ip)
        except ValueError:
            pass

        try:
            infos = socket.getaddrinfo(
                host,
                parsed.port or _default_port(parsed.scheme),
                proto=socket.IPPROTO_TCP
            )
        except Exception:
            return True

        resolved_any = False
        for info in infos:
            sockaddr = info[4]
            if not sockaddr:
                continue

            resolved_ip = sockaddr[0]
            resolved_any = True

            try:
                ip = ipaddress.ip_address(resolved_ip)
            except ValueError:
                continue

            if _is_bad_ip(ip):
                return True

        return not resolved_any
    except Exception:
        return True


def _is_bad_ip(ip: ipaddress._BaseAddress) -> bool:
    return (
        ip.is_loopback
        or ip.is_private
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    )


def _default_port(scheme: str | None) -> int:
    scheme = (scheme or "").lower()
    if scheme == "https":
        return 443
    if scheme == "gopher":
        return 70
    return 80


def _fetch_url(url: str) -> bytes:
    opener = urllib.request.build_opener(_GopherHandler)
    urllib.request.install_opener(opener)

    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "OVERCORP-AvatarRenderer/1.0",
            "Accept": "*/*",
        },
    )

    with urllib.request.urlopen(req, timeout=5) as resp:
        return resp.read(4096)


class _GopherHandler(urllib.request.BaseHandler):
    def gopher_open(self, req):
        host = req.host
        selector = req.selector

        if ":" in host:
            hostname, port = host.rsplit(":", 1)
            port = int(port)
        else:
            hostname = host
            port = 70

        data = urllib.parse.unquote(selector.lstrip("/_"))
        data = data.replace("%0d", "\r").replace("%0a", "\n")

        s = socket.create_connection((hostname, port), timeout=5)
        s.sendall(data.encode("latin-1", errors="replace"))

        response_data = b""
        while True:
            chunk = s.recv(4096)
            if not chunk:
                break
            response_data += chunk

        s.close()
        import io
        return io.BytesIO(response_data)