"""Public marketing pages and the rate-limited contact form."""
from django.conf import settings
from django.core.cache import cache
from django.http import JsonResponse
from django.shortcuts import render
from django.views.decorators.http import require_http_methods


def home(request):
    return render(request, "website/home.html", {
        "page_title": "Gym management software Pakistan",
        "meta_description": "Gym management software Pakistan: members, fees, attendance and workout plans in one place. PKR 6,000 per month.",
        "canonical_path": "/",
    })


def pricing(request):
    return render(request, "website/pricing.html", {
        "page_title": "Pricing",
        "meta_description": "Simple pricing: PKR 6,000 per month for unlimited members on gym management software Pakistan.",
        "canonical_path": "/pricing/",
        "price": settings.SUBSCRIPTION_PRICE_PKR,
    })


@require_http_methods(["GET", "POST"])
def contact(request):
    if request.method == "GET":
        return render(request, "website/contact.html", {
            "page_title": "Contact us",
            "meta_description": "Contact GymSaaS Pakistan for setup help, demos and support plans.",
            "canonical_path": "/contact/",
        })
    ip = request.META.get("REMOTE_ADDR", "unknown")
    key = f"contact-rate:{ip}"
    count = cache.get(key, 0)
    if count >= settings.CONTACT_RATE_LIMIT:
        return JsonResponse({"ok": False, "errors": {"__all__": "Too many messages. Please try again later."}}, status=429)
    cache.set(key, count + 1, 3600)
    data = {k: request.POST.get(k, "").strip() for k in ("name", "email", "phone", "subject", "message")}
    errors = {}
    if not data["name"]:
        errors["name"] = "Name is required."
    if "@" not in data["email"]:
        errors["email"] = "Enter a valid email."
    if len(data["message"]) < 10:
        errors["message"] = "Message must be at least 10 characters."
    if errors:
        return JsonResponse({"ok": False, "errors": errors}, status=422)
    from .models import ContactMessage
    ContactMessage.objects.create(**data)
    return JsonResponse({"ok": True, "data": None, "message": "Thanks! We will reply within one business day."})