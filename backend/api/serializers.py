"""DRF input validation serializers for Routewise API."""
from rest_framework import serializers


class AnalyzeRequestSerializer(serializers.Serializer):
    origin = serializers.JSONField()
    destination = serializers.JSONField()
    departure_time = serializers.CharField(required=False, allow_blank=True)
    load_lb = serializers.FloatField(min_value=0, max_value=80000)
    interval_mi = serializers.ChoiceField(choices=[10, 25, 50], default=25)
    routes_override = serializers.ListField(required=False, allow_empty=True)

    def validate(self, attrs):
        o = attrs.get("origin")
        d = attrs.get("destination")
        if not o:
            raise serializers.ValidationError({"origin": "Enter an origin."})
        if not d:
            raise serializers.ValidationError({"destination": "Enter a destination."})
        o_label = o.get("label", "") if isinstance(o, dict) else str(o)
        d_label = d.get("label", "") if isinstance(d, dict) else str(d)
        if o_label.strip() and o_label.strip().lower() == d_label.strip().lower():
            raise serializers.ValidationError(
                {"destination": "Destination must differ from origin."}
            )
        return attrs


class HeatmapRequestSerializer(serializers.Serializer):
    routes = serializers.ListField(min_length=1)
    departure_time = serializers.CharField(required=False, allow_blank=True)
    load_lb = serializers.FloatField(min_value=0, max_value=80000, default=38000)


class IncidentsRequestSerializer(serializers.Serializer):
    route_id = serializers.CharField(required=False, default="r1")
    route_label = serializers.CharField(required=False, default="Selected corridor")
    origin_label = serializers.CharField(required=False, default="Origin")
    destination_label = serializers.CharField(required=False, default="Destination")
    distance_mi = serializers.FloatField(required=False, min_value=0, default=1.0)
    traffic_delay_min = serializers.FloatField(required=False, min_value=0, default=0.0)
    geometry = serializers.ListField(min_length=2)
    checkpoints = serializers.ListField(required=False, default=list)
