import os
import time
import json
import fcntl
from pathlib import Path
from fastapi import FastAPI, Request
from fastapi.responses import PlainTextResponse, JSONResponse
from fastapi.exceptions import RequestValidationError
from pydantic import BaseModel

app = FastAPI(docs_url=None, redoc_url=None)


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, exc: RequestValidationError):
    """Cuando POST /accounts/activate recibe body vacío o mal formado, devuelve hint."""
    if request.method == "POST" and request.url.path == "/accounts/activate":
        return JSONResponse(
            {
                "status": "error",
                "message": "Body JSON requerido.",
                "required_fields": {
                    "uid":      "string — UID de la cuenta a activar (ej: 'oguricap')",
                    "activate": "boolean — true para activar, false para desactivar",
                },
                "example": {
                    "uid":      "oguricap",
                    "activate": True,
                },
            },
            status_code=422,
        )
    return JSONResponse({"status": "error", "detail": exc.errors()}, status_code=422)

# ── Flags ────────────────────────────────────────────────────────────────────
FLAG_SSRF   = os.getenv("FLAG_INTERNAL", "OVERCORP{y0u_r34ch3d_th3_1nn3r_s3rv1c3_v14_g0ph3r}")
FLAG_ACCOUNTS = os.getenv("FLAG_ACCOUNTS", "kipu{4yud4_t3ng0_Su3ñ000000O!}")

# ── Estado de cuentas (account_updater) — file-backed para multi-worker ─────
_ACCOUNTS_FILE = Path(os.getenv("ACCOUNTS_STATE_FILE", "/tmp/oc_accounts_state.json"))

_ACCOUNTS_DEFAULT: dict[str, dict] = {
    "jsmith": {
        "uid": "jsmith",
        "name": "John Smith",
        "active": False,
        "created_at": 1700000000.0,
        "updated_at": 1700000000.0,
    },
    "alopez": {
        "uid": "alopez",
        "name": "Ana López",
        "active": False,
        "created_at": 1700000001.0,
        "updated_at": 1700000001.0,
    },
    "admin": {
        "uid": "admin",
        "name": "OVERCORP Admin",
        "active": False,
        "created_at": 1700000002.0,
        "updated_at": 1700000002.0,
    },
    "oguricap": {
        "uid": "oguricap",
        "name": "Oguri Cap",
        "active": False,
        "created_at": 1700000003.0,
        "updated_at": 1700000003.0,
        "role": "developer",
        "mail": "oguricap@overcorp.sec",
        "password": os.getenv("OGURICAP_PASS", "R14S_B3ST0_W41FU"),
    },
}


def _load_accounts() -> dict[str, dict]:
    if not _ACCOUNTS_FILE.exists():
        return {k: dict(v) for k, v in _ACCOUNTS_DEFAULT.items()}
    try:
        with open(_ACCOUNTS_FILE, "r") as f:
            fcntl.flock(f, fcntl.LOCK_SH)
            data = json.load(f)
            fcntl.flock(f, fcntl.LOCK_UN)
        # Merge: preserve static fields (password etc) from default
        for uid, defaults in _ACCOUNTS_DEFAULT.items():
            if uid in data:
                for k, v in defaults.items():
                    if k not in data[uid]:
                        data[uid][k] = v
            else:
                data[uid] = dict(defaults)
        return data
    except Exception:
        return {k: dict(v) for k, v in _ACCOUNTS_DEFAULT.items()}


def _save_accounts(accounts: dict[str, dict]) -> None:
    # Only persist mutable fields; never write secrets to disk
    safe = {}
    for uid, acc in accounts.items():
        safe[uid] = {k: v for k, v in acc.items() if k != "password"}
    try:
        with open(_ACCOUNTS_FILE, "w") as f:
            fcntl.flock(f, fcntl.LOCK_EX)
            json.dump(safe, f)
            fcntl.flock(f, fcntl.LOCK_UN)
    except Exception:
        pass

# ── Estado de pricing (internal_service) ─────────────────────────────────────
PRODUCT_PRICES = {
    "audit_basic": 149.00,
    "audit_web": 299.00,
    "phishing_sim": 89.00,
    "infra_review": 459.00,
}

_quote_state: dict[str, dict] = {}


# ── Modelos ───────────────────────────────────────────────────────────────────
class AccountActionRequest(BaseModel):
    uid: str
    activate: bool


class QuoteRequest(BaseModel):
    uid: str
    product_code: str
    price: float | None = None  # ignorado; se acepta para no rechazar el body


# ── Raíz ─────────────────────────────────────────────────────────────────────
@app.get("/")
async def root():
    return JSONResponse({
        "service": "OVERCORP Internal Service v2.0",
        "access": "restricted",
        "endpoints": (
            "GET /accounts, GET /accounts/{uid}, POST /accounts/activate, "
            " GET /health, "
            "POST /pricing/quote, PUT /pricing/quote, GET /pricing/quote"
        ),
    })


@app.get("/health")
async def health():
    return JSONResponse({"status": "operational", "service": "overcorp-internal"})





# ── Accounts (account_updater) ────────────────────────────────────────────────
@app.get("/accounts")
async def list_accounts():
    accounts = _load_accounts()
    return JSONResponse({
        "status": "ok",
        "accounts": [
            {
                "uid": acc["uid"],
                "name": acc["name"],
                "active": acc["active"],
                "updated_at": acc["updated_at"],
            }
            for acc in accounts.values()
        ],
    })


# ── Admin Account Check (oguricap) ───────────────────────────────────────────
@app.get("/accounts/oguricap/status")
async def oguricap_status():
    """Consultado por el portal para saber si el panel admin está desbloqueado."""
    account = _load_accounts().get("oguricap", {})
    return JSONResponse({
        "active": account.get("active", False),
        "uid": "oguricap",
    })


class AdminAuthRequest(BaseModel):
    uid: str
    password: str


@app.post("/accounts/oguricap/auth")
async def oguricap_auth(payload: AdminAuthRequest):
    """Valida credenciales de oguricap — solo funciona si la cuenta está activa."""
    accounts = _load_accounts()
    # Re-inject password from default (not persisted to disk)
    account = accounts.get("oguricap", {})
    account["password"] = _ACCOUNTS_DEFAULT.get("oguricap", {}).get("password", "")
    if not account.get("active", False):
        return JSONResponse({"status": "locked", "message": "Cuenta no habilitada."}, status_code=403)
    if payload.uid == "oguricap" and payload.password == account.get("password", ""):
        return JSONResponse({
            "status": "ok",
            "uid": "oguricap",
            "name": account["name"],
            "mail": account.get("mail", "oguricap@overcorp.sec"),
            "role": account.get("role", "administrator"),
        })
    return JSONResponse({"status": "invalid", "message": "Credenciales incorrectas."}, status_code=401)

@app.get("/accounts/{uid}")
async def get_account(uid: str):
    account = _load_accounts().get(uid)
    if not account:
        return JSONResponse(
            {"status": "error", "message": f"Cuenta '{uid}' no encontrada."},
            status_code=404,
        )
    return JSONResponse({
        "status": "ok",
        "uid": account["uid"],
        "name": account["name"],
        "active": account["active"],
        "created_at": account["created_at"],
        "updated_at": account["updated_at"],
    })


@app.post("/accounts/activate")
async def activate_account(payload: AccountActionRequest):
    """
    Activa o desactiva una cuenta.
    Si queda activa, incluye la flag en la respuesta.
    Endpoint diseñado para ser alcanzado únicamente vía SSRF (Gopher).
    """
    accounts = _load_accounts()
    account = accounts.get(payload.uid)
    if not account:
        return JSONResponse(
            {"status": "error", "message": f"Cuenta '{payload.uid}' no encontrada."},
            status_code=404,
        )

    account["active"] = payload.activate
    account["updated_at"] = time.time()
    _save_accounts(accounts)

    action = "activada" if payload.activate else "desactivada"

    response: dict = {
        "status": "ok",
        "uid": account["uid"],
        "name": account["name"],
        "active": account["active"],
        "message": f"Cuenta {action} correctamente.",
        "updated_at": account["updated_at"],
    }

    if payload.activate:
        response["confidential"] = {
            "flag": FLAG_ACCOUNTS,
            "note": "[OVERCORP INTERNAL — CONFIDENTIAL] Acceso no autorizado detectado.",
        }

    # Si es oguricap y se activa, exponer credenciales del panel admin
    if payload.uid == "oguricap" and payload.activate:
        response["admin_panel"] = {
            "note": "Panel de administrador OVERCORP desbloqueado.",
            "login_url": "/admin",
            "uid": "oguricap",
            "password": account.get("password", ""),
            "warning": "[CLASSIFIED] — Acceso restringido a cuenta de administracion.",
        }

    return JSONResponse(response)



# ── Pricing / Race Condition (internal_service) ───────────────────────────────
@app.post("/pricing/quote")
async def set_quote(payload: QuoteRequest):
    """Fija el precio oficial del producto."""
    price = PRODUCT_PRICES.get(payload.product_code)
    if price is None:
        return JSONResponse(
            {"status": "error", "message": "Producto no válido."},
            status_code=400,
        )

    key = f"{payload.uid}:{payload.product_code}"
    _quote_state[key] = {
        "uid": payload.uid,
        "product_code": payload.product_code,
        "price": price,
        "updated_at": time.time(),
        "source": "post",
    }

    return JSONResponse({
        "status": "ok",
        "uid": payload.uid,
        "product_code": payload.product_code,
        "price": price,
    })


@app.put("/pricing/quote")
async def override_quote(payload: QuoteRequest):
    """VULN: PUT pone el precio en 0.0 sin validación."""
    key = f"{payload.uid}:{payload.product_code}"
    _quote_state[key] = {
        "uid": payload.uid,
        "product_code": payload.product_code,
        "price": 0.0,
        "updated_at": time.time(),
        "source": "put",
    }

    return JSONResponse({
        "status": "ok",
        "uid": payload.uid,
        "product_code": payload.product_code,
        "price": 0.0,
    })


@app.get("/pricing/quote")
async def get_quote(uid: str, product_code: str):
    key = f"{uid}:{product_code}"
    quote = _quote_state.get(key)

    if not quote:
        return JSONResponse(
            {"status": "error", "message": "No quote found."},
            status_code=404,
        )

    return JSONResponse({
        "status": "ok",
        "uid": quote["uid"],
        "product_code": quote["product_code"],
        "price": quote["price"],
        "updated_at": quote["updated_at"],
    })