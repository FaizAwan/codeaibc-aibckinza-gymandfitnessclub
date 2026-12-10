from django.urls import path
from django.views.generic import TemplateView

from . import views

app_name = "website"

urlpatterns = [
    path("", views.home, name="home"),
    path("about/", TemplateView.as_view(template_name="website/about.html"), name="about"),
    path("features/", TemplateView.as_view(template_name="website/features.html"), name="features"),
    path("services/", TemplateView.as_view(template_name="website/services.html"), name="services"),
    path("pricing/", views.pricing, name="pricing"),
    path("contact/", views.contact, name="contact"),
]