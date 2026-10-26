from fastapi import APIRouter, Request, Form
from fastapi.responses import HTMLResponse, RedirectResponse, JSONResponse
from fastapi.templating import Jinja2Templates

from app.ldap_auth import authenticate_user, authenticate_user_vuln

router = APIRouter()
templates = Jinja2Templates(directory="app/templates")


@router.get("/login", response_class=HTMLResponse)
async def login_page(request: Request, error: str = ""):
    return templates.TemplateResponse("login.html", {
        "request": request,
        "error": error
    })


@router.post("/login", response_class=HTMLResponse)
async def login_post(
    request: Request,
    username: str = Form(...),
    password: str = Form(...)
):
    user = authenticate_user(username, password)

    if user:
        request.session["user"] = user
        return RedirectResponse(url="/dashboard", status_code=302)

    return templates.TemplateResponse("login.html", {
        "request": request,
        "error": "Credenciales inválidas. Verifique su acceso OVERCORP."
    })


# ── VULN: Blind LDAP Attribute Extraction Oracle ────────────────────────────
# Ruta vulnerable diseñada para el challenge.
# Acepta GET y arma el filtro LDAP dentro de authenticate_user_vuln()
# usando entrada no escapada. La respuesta solo expone un booleano observable:
#   {"status": "ok"}       -> el filtro hizo match
#   {"status": "invalid"}  -> el filtro no hizo match
#
# Esto permite automatizar extracción ciega sobre atributos como userPassword.

@router.get("/login-api")
async def login_api_get(
    request: Request,
    username: str = "",
    password: str = ""
):
    ok = authenticate_user_vuln(username, password)

    if ok:
        return JSONResponse({"status": "ok"}, status_code=200)

    return JSONResponse({"status": "invalid"}, status_code=200)


@router.get("/logout")
async def logout(request: Request):
    request.session.clear()
    return RedirectResponse(url="/login", status_code=302)