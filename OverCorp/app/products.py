import json
import os
import time
import urllib.parse
import urllib.request
from html import escape
from io import BytesIO

from fastapi import APIRouter, Request, Form
from fastapi.responses import HTMLResponse, RedirectResponse, StreamingResponse, JSONResponse
from fastapi.templating import Jinja2Templates
from jinja2 import Environment
from reportlab.lib.pagesizes import A4
from reportlab.lib import colors
from reportlab.lib.units import cm
from reportlab.platypus import (
    SimpleDocTemplate,
    Table,
    TableStyle,
    Paragraph,
    Spacer,
    KeepTogether,
)
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle

from .database import (
    create_product_order,
    get_products_by_user,
    get_or_create_profile,
    list_catalog_products,
    get_catalog_product,
    get_product,
)

router = APIRouter()
templates = Jinja2Templates(directory="app/templates")

INTERNAL_SERVICE_HOST = os.getenv("INTERNAL_SERVICE_HOST", "overcorp-internal")
INTERNAL_SERVICE_PORT = int(os.getenv("INTERNAL_SERVICE_PORT", "9000"))


@router.get("/products", response_class=HTMLResponse)
async def products_page(request: Request):
    user = request.session.get("user")
    if not user:
        return RedirectResponse(url="/login")

    profile = get_or_create_profile(user["uid"])
    products = get_products_by_user(user["uid"])
    catalog_products = list_catalog_products()

    return templates.TemplateResponse("products.html", {
        "request": request,
        "user": user,
        "profile": profile,
        "products": products,
        "catalog_products": catalog_products,
        "generated_receipt_id": None,
        "generated_receipt_price": None,
    })


@router.api_route("/products/receipt", methods=["POST", "PUT"])
async def generate_receipt(
    request: Request,
    product_code: str = Form(None),
    description: str = Form(""),
    price: float = Form(None),
):
    """
    POST:
      envía producto + precio al servicio interno por POST.

    PUT:
      mismo flujo, pero usa PUT hacia el servicio interno.
      Esto permite la carrera con precio 0.
    """
    user = request.session.get("user")
    if not user:
        return JSONResponse({"status": "error", "message": "Sesión no válida."}, status_code=401)

    if product_code is None or price is None:
        form = await request.form()
        product_code = str(form.get("product_code", "")).strip()
        description = str(form.get("description", "")).strip()
        try:
            price = float(form.get("price", "0"))
        except Exception:
            price = None

    selected_product = get_catalog_product(product_code)
    if not selected_product:
        return JSONResponse({"status": "error", "message": "Producto no válido."}, status_code=400)

    if price is None:
        return JSONResponse({"status": "error", "message": "Precio inválido."}, status_code=400)

    internal_method = request.method.upper()

    _update_internal_quote(
        uid=user["uid"],
        product_code=product_code,
        price=price,
        method=internal_method,
    )

    # Ventana de carrera — ampliada para que el PUT externo pueda ganar
    time.sleep(2.0)

    quote = _fetch_internal_quote(
        uid=user["uid"],
        product_code=product_code,
    )

    # Si el internal service devolvió un precio (incluyendo 0.0 por race condition),
    # usarlo; si no hay quote, usar el precio oficial del catálogo.
    if "price" in quote:
        final_price = float(quote["price"])
    else:
        final_price = float(selected_product.price)
    order = create_product_order(
        uid=user["uid"],
        product_code=product_code,
        user_description=description,
        final_price=final_price,
    )

    response_data = {
        "status": "ok",
        "message": "Boleta generada correctamente.",
        "receipt_id": order.id,
        "final_price": order.price,
        "download_url": f"/products/receipt/download/{order.id}",
    }

    if order.price == 0.0:
        response_data["flag"] = "kipu{H4sh1r3_H4sh1r3_Um4musum3}"

    return JSONResponse(response_data)


@router.get("/products/receipt/download/{product_id}")
async def download_receipt(request: Request, product_id: int):
    user = request.session.get("user")
    if not user:
        return RedirectResponse(url="/login")

    product = get_product(product_id)
    if not product or product.owner_uid != user["uid"]:
        return RedirectResponse(url="/products")

    pdf_buffer = _build_receipt_pdf(user, product)

    return StreamingResponse(
        pdf_buffer,
        media_type="application/pdf",
        headers={"Content-Disposition": f"attachment; filename=boleta_OC{product.id:06d}.pdf"},
    )


def _update_internal_quote(uid: str, product_code: str, price: float, method: str = "POST") -> dict:
    url = f"http://{INTERNAL_SERVICE_HOST}:{INTERNAL_SERVICE_PORT}/pricing/quote"
    payload = json.dumps({
        "uid": uid,
        "product_code": product_code,
        "price": price,
    }).encode()

    req = urllib.request.Request(
        url,
        data=payload,
        method=method,
        headers={
            "Content-Type": "application/json",
            "User-Agent": "OVERCORP-Web/2.0",
        },
    )

    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            return json.loads(resp.read().decode())
    except urllib.error.HTTPError:
        # El servicio interno rechazó — se continúa con precio del catálogo
        return {}


def _fetch_internal_quote(uid: str, product_code: str) -> dict:
    params = urllib.parse.urlencode({
        "uid": uid,
        "product_code": product_code,
    })
    url = f"http://{INTERNAL_SERVICE_HOST}:{INTERNAL_SERVICE_PORT}/pricing/quote?{params}"

    req = urllib.request.Request(
        url,
        headers={"User-Agent": "OVERCORP-Web/2.0"},
    )

    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            return json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return {}
        raise


def _build_receipt_pdf(user: dict, product) -> BytesIO:
    buffer = BytesIO()
    doc = SimpleDocTemplate(
        buffer,
        pagesize=A4,
        rightMargin=2 * cm,
        leftMargin=2 * cm,
        topMargin=2 * cm,
        bottomMargin=2 * cm,
    )

    env = Environment(autoescape=False)
    rendered_description = env.from_string(product.description).render(
        config={k: v for k, v in os.environ.items()},
        user=user,
        request=None,
    )
    rendered_description = _prepare_pdf_text(rendered_description)

    styles = getSampleStyleSheet()
    elements = []

    title_style = ParagraphStyle(
        "OC_Title",
        parent=styles["Title"],
        fontName="Helvetica-Bold",
        fontSize=22,
        leading=26,
        textColor=colors.HexColor("#0aff9d"),
        spaceAfter=6,
    )
    sub_style = ParagraphStyle(
        "OC_Sub",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=10,
        leading=13,
        textColor=colors.HexColor("#777777"),
    )
    label_style = ParagraphStyle(
        "OC_Label",
        parent=styles["Normal"],
        fontName="Helvetica-Bold",
        fontSize=10,
        leading=12,
        textColor=colors.HexColor("#0d1117"),
    )
    value_style = ParagraphStyle(
        "OC_Value",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=10,
        leading=13,
        textColor=colors.black,
        wordWrap="CJK",
    )
    description_style = ParagraphStyle(
        "OC_Description",
        parent=styles["Normal"],
        fontName="Helvetica",
        fontSize=9,
        leading=12,
        textColor=colors.black,
        wordWrap="CJK",
        allowWidows=1,
        allowOrphans=1,
    )

    elements.append(Paragraph("OVERCORP SECURITY ANALYSIS", title_style))
    elements.append(Paragraph("Boleta de Servicio — Documento Oficial", sub_style))
    elements.append(Spacer(1, 0.5 * cm))

    data = [
        [Paragraph("Campo", label_style), Paragraph("Valor", label_style)],
        [Paragraph("ID Boleta", label_style), Paragraph(f"OC-{product.id:06d}", value_style)],
        [Paragraph("Cliente", label_style), Paragraph(escape(user["cn"]), value_style)],
        [Paragraph("UID", label_style), Paragraph(escape(user["uid"]), value_style)],
        [Paragraph("Servicio / Producto", label_style), Paragraph(escape(product.name), value_style)],
        [Paragraph("Código", label_style), Paragraph(escape(product.code), value_style)],
        [Paragraph("Descripción catálogo", label_style), Paragraph(escape(product.catalog_description), value_style)],
        [Paragraph("Precio Final", label_style), Paragraph(f"${product.price:.2f} USD", value_style)],
    ]

    table = Table(data, colWidths=[5 * cm, 11 * cm])
    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0d1117")),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.HexColor("#0aff9d")),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, 0), 12),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f5f5f5")]),
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#cccccc")),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 8),
        ("RIGHTPADDING", (0, 0), (-1, -1), 8),
        ("TOPPADDING", (0, 0), (-1, -1), 8),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 8),
    ]))
    elements.append(table)
    elements.append(Spacer(1, 0.45 * cm))

    elements.append(KeepTogether([
        Paragraph("Descripción solicitada por el cliente", label_style),
        Spacer(1, 0.15 * cm),
        Table(
            [[Paragraph(rendered_description, description_style)]],
            colWidths=[16 * cm],
            style=TableStyle([
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#fafafa")),
                ("BOX", (0, 0), (-1, -1), 0.6, colors.HexColor("#cccccc")),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 10),
                ("RIGHTPADDING", (0, 0), (-1, -1), 10),
                ("TOPPADDING", (0, 0), (-1, -1), 10),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 10),
            ]),
        ),
    ]))

    elements.append(Spacer(1, 0.8 * cm))
    elements.append(Paragraph(
        "Este documento es emitido electrónicamente por el sistema OVERCORP Portal v2.4. "
        "Conserve este comprobante para sus registros.",
        value_style
    ))

    doc.build(elements)
    buffer.seek(0)
    return buffer


def _prepare_pdf_text(text: str) -> str:
    normalized = (text or "").replace("\r\n", "\n").replace("\r", "\n")
    normalized = normalized[:12000]
    escaped = escape(normalized)
    return escaped.replace("\n", "<br/>")