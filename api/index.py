"""Vercel Python serverless WSGI entrypoint for the Django backend."""
from pathlib import Path
import os
import sys

BACKEND_DIR = str(Path(__file__).resolve().parent.parent / "backend")
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "routewise_backend.settings")

from routewise_backend.wsgi import application

app = application
