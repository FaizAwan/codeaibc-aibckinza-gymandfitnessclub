from django.urls import path

from . import views

app_name = "tenants"

urlpatterns = [
    path("", views.billing_view, name="billing"),
    path("pay/", views.pay_gateway_view, name="pay"),
    path("transfer/", views.bank_transfer_view, name="transfer"),
    path("callback/<str:method>/", views.gateway_callback_view, name="callback"),
]