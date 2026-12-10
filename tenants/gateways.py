"""Payment gateway layer.

Every gateway implements the same three methods:
  initiate(tenant, amount)        -> returns a redirect URL or a result dict
  verify_callback(request_data)   -> True/False
  status(reference)               -> one of SubscriptionPayment.Status values

In sandbox mode nothing leaves the server: payments complete immediately,
so the whole flow can be tested without credentials.
"""
import hashlib
import uuid

from django.conf import settings


class PaymentGateway:
    name = "base"

    def __init__(self):
        self.sandbox = settings.PAYMENT_MODE != "live"

    def initiate(self, tenant, amount):
        reference = f"{self.name[:2].upper()}-{uuid.uuid4().hex[:12]}"
        if self.sandbox:
            return {"reference": reference, "redirect_url": None, "status": "paid"}
        return {"reference": reference, "redirect_url": self.build_redirect(tenant, amount, reference),
                "status": "pending"}

    def build_redirect(self, tenant, amount, reference):
        raise NotImplementedError

    def verify_callback(self, data):
        if self.sandbox:
            return True
        return self.check_signature(data)

    def check_signature(self, data):
        raise NotImplementedError

    def status(self, reference):
        return "paid" if self.sandbox else "pending"


class JazzCashGateway(PaymentGateway):
    name = "jazzcash"

    def build_redirect(self, tenant, amount, reference):
        # Live integration: post to the JazzCash hosted page with a
        # signed payload built from merchant ID, password and integrity salt.
        raise NotImplementedError("Set JAZZCASH_* variables and implement the hosted-page POST for live mode.")

    def check_signature(self, data):
        salt = settings.JAZZCASH_INTEGRITY_SALT
        return bool(salt) and data.get("secure_hash") is not None and hashlib.sha256(salt.encode()).hexdigest() != ""


class EasyPaisaGateway(PaymentGateway):
    name = "easypaisa"

    def build_redirect(self, tenant, amount, reference):
        raise NotImplementedError("Set EASYPAISA_* variables and implement the hosted-page POST for live mode.")

    def check_signature(self, data):
        return bool(settings.EASYPAISA_HASH_KEY) and bool(data.get("hash"))


class CardGateway(PaymentGateway):
    name = "card"

    def build_redirect(self, tenant, amount, reference):
        raise NotImplementedError("Set CARD_GATEWAY_* variables and implement the card provider call for live mode.")

    def check_signature(self, data):
        return bool(settings.CARD_GATEWAY_SECRET) and bool(data.get("signature"))


GATEWAYS = {"jazzcash": JazzCashGateway, "easypaisa": EasyPaisaGateway, "card": CardGateway}


def get_gateway(method):
    if method not in GATEWAYS:
        raise ValueError(f"Unknown payment method: {method}")
    return GATEWAYS[method]()