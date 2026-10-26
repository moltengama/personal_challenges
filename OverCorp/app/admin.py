import json
import os
import urllib.request
from pathlib import Path

from fastapi import APIRouter, Request, Form
from fastapi.responses import HTMLResponse, RedirectResponse, FileResponse, JSONResponse
from fastapi.templating import Jinja2Templates

router = APIRouter()
templates = Jinja2Templates(directory="app/templates")

INTERNAL_SERVICE_HOST = os.getenv("127.0.0.1", "127.0.0.1")
INTERNAL_SERVICE_PORT = int(os.getenv("INTERNAL_SERVICE_PORT", "9000"))

# Ruta fija al ejecutable — sin interpolación de input del usuario
_APP_FILE = Path(os.getenv("OVERCORP_CLIENT_PATH", "app/static/downloads/cifrador"))
_APP_FILENAME = "OVERCORPClient.exe"


def _validate_oguricap(uid: str, password: str) -> dict | None:
    try:
        url = f"http://{INTERNAL_SERVICE_HOST}:{INTERNAL_SERVICE_PORT}/accounts/oguricap/auth"
        payload = json.dumps({"uid": uid, "password": password}).encode()
        req = urllib.request.Request(
            url,
            data=payload,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "User-Agent": "OVERCORP-Web/2.0",
            },
        )
        with urllib.request.urlopen(req, timeout=3) as resp:
            data = json.loads(resp.read().decode())
            if data.get("status") == "ok":
                return data
            return None
    except Exception:
        return None


def _require_admin(request: Request):
    return request.session.get("admin_user")


@router.get("/admin", response_class=HTMLResponse)
async def admin_login_page(request: Request):
    if request.session.get("admin_user"):
        return RedirectResponse(url="/admin/panel")
    return templates.TemplateResponse("login_dev.html", {
        "request": request,
        "error": None,
    })


@router.post("/admin", response_class=HTMLResponse)
async def admin_login_post(
    request: Request,
    username: str = Form(...),
    password: str = Form(...),
):
    user_data = _validate_oguricap(username, password)
    if user_data:
        request.session["admin_user"] = {
            "uid": user_data["uid"],
            "name": user_data["name"],
            "mail": user_data["mail"],
            "role": user_data["role"],
        }
        return RedirectResponse(url="/admin/panel", status_code=302)

    return templates.TemplateResponse("login_dev.html", {
        "request": request,
        "error": "Credenciales inválidas.",
    })


@router.get("/admin/panel", response_class=HTMLResponse)
async def admin_panel(request: Request):
    admin = _require_admin(request)
    if not admin:
        return RedirectResponse(url="/admin")
    return templates.TemplateResponse("admin_panel.html", {
        "request": request,
        "admin": admin,
    })


@router.get("/admin/download/client")
async def download_client(request: Request):
    """
    Descarga OVERCORPClient.exe desde una ruta fija hardcodeada.
    No acepta parámetros del usuario — inmune a LFI/path traversal.
    """
    admin = _require_admin(request)
    if not admin:
        return RedirectResponse(url="/admin")

    # Resolver la ruta absoluta desde la raíz del proyecto
    resolved = _APP_FILE.resolve()

    if not resolved.exists() or not resolved.is_file():
        return JSONResponse(
            {"status": "error", "message": "Archivo no disponible."},
            status_code=404,
        )

    return FileResponse(
        path=str(resolved),
        filename=_APP_FILENAME,
        media_type="application/octet-stream",
    )


@router.get("/admin/logout")
async def admin_logout(request: Request):
    request.session.pop("admin_user", None)
    return RedirectResponse(url="/admin")