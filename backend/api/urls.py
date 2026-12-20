from django.urls import path
from api import views

urlpatterns = [
    path("health", views.health_view, name="health"),
    path("geocode", views.geocode_view, name="geocode"),
    path("reverse-geocode", views.reverse_geocode_view, name="reverse-geocode"),
    path("analyze", views.analyze_view, name="analyze"),
    path("heatmap", views.heatmap_view, name="heatmap"),
    path("incidents", views.incidents_view, name="incidents"),
]
