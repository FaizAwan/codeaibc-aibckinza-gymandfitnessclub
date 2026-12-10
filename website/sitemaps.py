"""Sitemap listing public pages only. Tenant, billing and admin pages are never included."""
from django.contrib.sitemaps import Sitemap
from django.urls import reverse


class StaticViewSitemap(Sitemap):
    priority = 0.8
    changefreq = "weekly"

    def items(self):
        return ["website:home", "website:about", "website:features", "website:services",
                "website:pricing", "website:contact"]

    def location(self, item):
        return reverse(item)