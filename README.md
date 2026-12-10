# Gym SaaS (Django)

A multi-tenant gym management system built with Django.

## Requirements

- Python 3.12 or 3.13
- Dependencies from `requirements.txt`

## Setup

```bash
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env             # then edit the values
python manage.py migrate
python manage.py runserver
```

Visit http://127.0.0.1:8000/ for the public site and http://127.0.0.1:8000/accounts/login/ to log in.

## Configuration

`config/settings.py` loads a `.env` file from the project root automatically when it exists (via `python-dotenv`). Real environment variables always take priority over `.env` values.

## Database

- **Not set (default):** SQLite file `db.sqlite3`. No server or extra driver needed.
- **Set `DATABASE_URL`** to a PostgreSQL URL, for example `postgres://gym_user:password@localhost:5432/gym_saas`. This requires `psycopg` from `requirements.txt`.

### Troubleshooting: "Error loading psycopg2 or psycopg module"

1. Activate the virtual environment and run `pip install -r requirements.txt`.
2. Check the driver: `python -c "import psycopg; print(psycopg.__version__)"`.
3. If you do not need PostgreSQL yet, clear `DATABASE_URL` to use SQLite.

## Secure cookies

Secure cookies (`SESSION_COOKIE_SECURE`, `CSRF_COOKIE_SECURE`) are enabled only when `DJANGO_DEBUG` is off, because they require HTTPS. The in-browser preview runs over `http://localhost` with debug on, so cookies work there without HTTPS. Production deployments must serve over HTTPS and set `DJANGO_DEBUG=False`.

## Payments

`PAYMENT_MODE=sandbox` (the default) completes subscription payments immediately with no provider call, so the billing flow can be tested without credentials. Set `PAYMENT_MODE=live` only after adding the gateway secrets to `.env`.

## Common commands

```bash
python manage.py createsuperuser
python manage.py test
```