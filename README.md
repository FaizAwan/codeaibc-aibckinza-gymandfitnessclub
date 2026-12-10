# Gym SaaS (Django)

A multi-tenant gym management system built with Django.

## Requirements

- Python 3.13 (see `.python-version`)
- Dependencies from `requirements.txt`

## Setup

```bash
python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt
python manage.py migrate
python manage.py runserver
```

## Database

The project chooses its database from the `DATABASE_URL` environment variable:

- **Not set (default):** a local SQLite file, `db.sqlite3`. No database server or extra driver is needed, so `manage.py` starts straight away.
- **Set to a PostgreSQL URL:** for example `DATABASE_URL=postgres://gym_user:password@localhost:5432/gym_saas`. This requires the `psycopg` driver from `requirements.txt`.

Copy `.env.example` to `.env` and adjust the values. Load the variables with your shell or a tool such as `python-dotenv`.

### Troubleshooting: "Error loading psycopg2 or psycopg module"

This error means `DATABASE_URL` points to PostgreSQL but the driver is missing or does not match your Python version.

1. Confirm the virtual environment is active and run `pip install -r requirements.txt`.
2. Check the driver: `python -c "import psycopg; print(psycopg.__version__)"`.
3. If you do not need PostgreSQL yet, clear `DATABASE_URL` to use SQLite.

## Common commands

```bash
python manage.py createsuperuser
python manage.py test
```