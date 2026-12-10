from django.http import JsonResponse
from django.urls import path

from accounts.permissions import super_admin_required

app_name = "superadmin"


@super_admin_required
def dashboard(request):
    # Platform dashboard JSON; the full panel is built in the next iteration.
    return JsonResponse({"ok": True, "data": {"platform": "GymSaaS"}, "message": ""})


urlpatterns = [
    path("", dashboard, name="dashboard"),
]