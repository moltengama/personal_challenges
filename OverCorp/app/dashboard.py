from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from fastapi.templating import Jinja2Templates
from .database import get_products_by_user, get_or_create_profile

router = APIRouter()
templates = Jinja2Templates(directory="app/templates")


def require_session(request: Request):
    return request.session.get("user")


@router.get("/dashboard", response_class=HTMLResponse)
async def dashboard(request: Request):
    user = require_session(request)
    if not user:
        return RedirectResponse(url="/login")
    profile = get_or_create_profile(user["uid"])
    products = get_products_by_user(user["uid"])
    return templates.TemplateResponse("dashboard.html", {
        "request": request,
        "user": user,
        "profile": profile,
        "products": products,
    })