"""Billing pages: view plan, pay via gateway, or submit a bank transfer."""
from decimal import Decimal, InvalidOperation

from django.conf import settings
from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.shortcuts import get_object_or_404, redirect, render
from django.views.decorators.http import require_http_methods

from .gateways import GATEWAYS, get_gateway
from .models import SubscriptionPayment
from .services import extend_subscription

MAX_UPLOAD = settings.MAX_UPLOAD_SIZE
ALLOWED_TYPES = settings.ALLOWED_RECEIPT_TYPES


@login_required
def billing_view(request):
    tenant = request.tenant
    if tenant is None:
        return redirect("accounts:redirect")
    payments = SubscriptionPayment.objects.for_tenant(tenant)[:20]
    return render(request, "tenants/billing.html", {
        "tenant": tenant,
        "price": settings.SUBSCRIPTION_PRICE_PKR,
        "payments": payments,
        "methods": SubscriptionPayment.Method.choices,
        "page_title": "Billing",
    })


@login_required
@require_http_methods(["POST"])
def pay_gateway_view(request):
    tenant = request.tenant
    method = request.POST.get("method", "")
    if method not in GATEWAYS:
        messages.error(request, "Please choose a valid payment method.")
        return redirect("tenants:billing")
    gateway = get_gateway(method)
    result = gateway.initiate(tenant, settings.SUBSCRIPTION_PRICE_PKR)
    payment = SubscriptionPayment.objects.create(
        tenant=tenant, amount=Decimal(settings.SUBSCRIPTION_PRICE_PKR), method=method,
        reference=result["reference"],
        status=SubscriptionPayment.Status.PAID if result["status"] == "paid" else SubscriptionPayment.Status.PENDING,
    )
    if payment.status == SubscriptionPayment.Status.PAID:
        extend_subscription(tenant)
        messages.success(request, "Payment successful. Your subscription is renewed.")
        return redirect("gym:dashboard")
    return redirect(result["redirect_url"])


@login_required
@require_http_methods(["POST"])
def bank_transfer_view(request):
    tenant = request.tenant
    reference = request.POST.get("reference", "").strip()
    amount_raw = request.POST.get("amount", "").strip()
    paid_on = request.POST.get("paid_on", "")
    receipt = request.FILES.get("receipt")
    errors = {}
    if not reference or len(reference) > 100:
        errors["reference"] = "Enter a transaction reference (max 100 characters)."
    try:
        amount = Decimal(amount_raw)
        if amount <= 0:
            errors["amount"] = "Amount must be greater than zero."
    except (InvalidOperation, ValueError):
        errors["amount"] = "Enter a valid amount."
    if not paid_on:
        errors["paid_on"] = "Enter the transfer date."
    if receipt:
        if receipt.content_type not in ALLOWED_TYPES:
            errors["receipt"] = "Receipt must be a PDF, JPG or PNG."
        elif receipt.size > MAX_UPLOAD:
            errors["receipt"] = "Receipt must be 5 MB or smaller."
    if errors:
        return render(request, "tenants/billing.html", {
            "tenant": tenant, "price": settings.SUBSCRIPTION_PRICE_PKR,
            "payments": SubscriptionPayment.objects.for_tenant(tenant)[:20],
            "methods": SubscriptionPayment.Method.choices, "errors": errors,
            "page_title": "Billing",
        }, status=422)
    from .uploads import save_receipt
    stored_path = save_receipt(receipt, tenant.id) if receipt else ""
    SubscriptionPayment.objects.create(
        tenant=tenant, amount=amount, method=SubscriptionPayment.Method.BANK_TRANSFER,
        reference=reference, paid_on=paid_on, receipt_path=stored_path,
        status=SubscriptionPayment.Status.PENDING,
    )
    messages.success(request, "Transfer submitted. We will confirm it within one business day.")
    return redirect("tenants:billing")


@login_required
@require_http_methods(["GET"])
def gateway_callback_view(request, method):
    gateway = get_gateway(method)
    if not gateway.verify_callback(request.GET):
        messages.error(request, "Payment could not be verified.")
        return redirect("tenants:billing")
    reference = request.GET.get("reference", "")
    payment = get_object_or_404(SubscriptionPayment.objects.for_tenant(request.tenant), reference=reference)
    if payment.status == SubscriptionPayment.Status.PENDING:
        payment.status = SubscriptionPayment.Status.PAID
        payment.save(update_fields=["status"])
        extend_subscription(request.tenant)
    messages.success(request, "Payment confirmed. Subscription renewed.")
    return redirect("gym:dashboard")