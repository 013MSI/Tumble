# Tumble

Tumble lets residents of an apartment building book the shared laundry room. Residents see which washers and dryers are free, reserve a time, pay, and get a reminder when it's time to check in. Property managers run their machines, deal with reported problems, and track usage and revenue. The Tumble team sees how every building is doing.

Tumble was built as part of CSC33600 Introduction to Database Systems at CCNY.

![The resident Machines page](docs/screenshots/resident-machines.png)

## Why

Residents usually can't tell whether a machine is free until they walk to the laundry room, and managers have little idea how the machines are used or what they earn. Tumble gives both sides one place to see machine status, bookings and payments, all kept in a single relational database.

## Features

### Residents

- Sign up for an apartment building and see every washer and dryer: price, cycle length, booking hours and open times.
- Book up to five machines in one checkout. Times are held for a few minutes while you pay. Payment is simulated with test cards.
- Ask the booking assistant in plain words, for example "washer tomorrow after 8". It suggests open times. You still confirm and pay yourself.
- Check in during the window before your booking. A timer then counts down the cycle.
- Cancel up to the moment the booking starts. The refund depends on how early you cancel.
- Join a waitlist when a machine is full for the day. If someone cancels, the first person in line gets an exclusive ten-minute offer.
- Earn Tumble Points: ten points per dollar spent, each worth one cent at checkout.
- Report a broken machine, and get told when the manager has fixed it.
- The notification bell covers upcoming bookings, check-in reminders, finished cycles, cancellations, waitlist offers and building announcements.
- History lists past bookings, payments, refunds and points.

### Property managers

![The manager Overview page](docs/screenshots/manager-overview.png)

- See every building they manage: machines that need attention, machine status, machines in use now, and the building's share of revenue.
- Add machines and set price, cycle length, booking hours and status. Schedule maintenance ahead of time.
- Taking a machine out of order cancels its upcoming bookings and refunds residents in full. Other machines in the same checkout keep their bookings.
- Get a bell alert for each problem report. Resolve it or mark the machine out of order from **Problems**.
- Send announcements of up to 500 characters to a building's residents.
- Usage and revenue reports by building and date range, with CSV export.

### Developers (the Tumble team)

![The developer Overview page](docs/screenshots/developer-overview.png)

- See Tumble's net (its 20% commission minus the Tumble Points it pays for), revenue and refunds across all buildings, compared with the previous period.
- Track active buildings and residents, new sign-ups and unspent points.
- Search, sort and export buildings, and open any building to see its managers, machines and chart.

There is no developer sign-up. Create a developer account from the command line. It asks for a name, email and password:

```sh
docker compose run --rm migrate python -m backend.create_developer   # with Docker
python -m backend.create_developer                                   # without Docker
```

## Tech stack

| Layer | What we used |
| --- | --- |
| Frontend | React 19 and Vite, with plain JavaScript and CSS |
| Backend | Python 3 and Flask 3: REST JSON API with session cookie login |
| Database | MySQL 8 through `mysql-connector-python`, with hand-written SQL and no ORM |
| Booking assistant | Groq (`https://console.groq.com/home`) or any OpenAI-compatible API. Without one, a built-in phrase matcher takes over. |
| Serving | Nginx serves the built frontend and forwards `/api` to Gunicorn |
| Packaging and CI | Docker Compose and GitHub Actions |

## Quick start with Docker

1. Install Docker with Compose v2, then copy `.env.example` to `.env` in the repository root.
2. In `.env`, set `MYSQL_PASSWORD`, `MYSQL_ROOT_PASSWORD` and `FLASK_SECRET_KEY`. Port settings are listed under [Configuration](#configuration).
3. Start everything:

   ```sh
   docker compose up --build --detach --wait
   ```

4. Open <http://localhost:8080> and sign in with a demo account.

Compose starts MySQL, applies any database upgrades, starts the API, and serves the site.

| Command | Use |
| --- | --- |
| `docker compose ps` | Check that the services are healthy |
| `docker compose logs migrate api web` | Troubleshoot startup |
| `docker compose down` | Stop the app and keep the data |

### Demo accounts

Every demo account uses the password `password123`.

| Role | Email | Building |
| --- | --- | --- |
| Resident | `james@tumble.test` | Harlem Heights |
| Resident | `nina@tumble.test` | Riverside Lofts |
| Resident | `sofia@tumble.test` | Hamilton Terrace |
| Manager | `manager1@tumble.test` | Harlem Heights |
| Manager | `manager2@tumble.test` | Riverside Lofts |
| Manager | `manager3@tumble.test` | Hamilton Terrace |

The full list is at the top of the sample data in [`db/schema.sql`](db/schema.sql). To get a developer account, run `create_developer` as shown above.

## Run without Docker

You need Python 3.11 or newer, Node 22 and MySQL 8.

1. Copy `.env.example` to `.env` and fill in the MySQL settings. The backend reads this file automatically.
2. Create the database. In the MySQL client as root, use the same user and password as in `.env`:

   ```sql
   CREATE DATABASE IF NOT EXISTS tumble;
   CREATE USER IF NOT EXISTS 'tumble_user'@'localhost' IDENTIFIED BY 'change_me';
   GRANT ALL PRIVILEGES ON tumble.* TO 'tumble_user'@'localhost';
   USE tumble;
   SOURCE db/schema.sql;
   ```

3. Install the backend, apply upgrades, and start the API on <http://127.0.0.1:5000>:

   ```sh
   python -m pip install -r backend/requirements.txt
   python -m backend.migrate_db
   python -m backend.app
   ```

4. In a second terminal, start the frontend on <http://localhost:5173>:

   ```sh
   cd frontend
   npm install
   npm run dev
   ```

## Configuration

All settings live in `.env`. [`.env.example`](.env.example) describes each one.

- `TUMBLE_HTTP_PORT` changes the web port from 8080. `TUMBLE_MYSQL_PORT` gives Docker's MySQL its own port.
- `GROQ_API_KEY` turns on the AI booking assistant. Without a key, the assistant still understands common phrases.
- `TUMBLE_SECURE_COOKIES=1` is for serving over HTTPS. For local HTTPS, see [`docker-compose.https.yml`](docker-compose.https.yml).

The site listens only on localhost by default. Because the sample data includes demo accounts with a shared password, don't put it on a public address.

## How the database is used

The database is the core of Tumble, so most of the important rules are enforced in MySQL itself rather than only in Python.

- **Constraints.** Foreign keys with `ON DELETE CASCADE`, `UNIQUE` keys and `CHECK` constraints protect the data. For example, a booking can have only one payment, a refund can't exceed the charge, and the same notification can't be stored twice.
- **Transactions and row locks.** Holding, paying for and cancelling bookings happen inside transactions that lock rows with `SELECT ... FOR UPDATE`. Rows are always locked in the same order: tenant, then machine, then booking. That way two residents can't book the same time, and one machine going down can't half-refund a checkout.
- **Overlap checks.** A new booking is accepted only if no existing booking, hold or maintenance window on that machine overlaps it.
- **Reports in SQL.** Usage, revenue, commission and refund figures are computed with `GROUP BY` queries over bookings and payments.
- **Migrations.** [`db/schema.sql`](db/schema.sql) builds a fresh database with sample data. `python -m backend.migrate_db` brings an older database up to date by running the `db/migrate_*.sql` files it still needs. It is safe to run more than once.
- **Notifications.** Notifications are stored as rows and created when the bell checks for new ones, which it does every 20 seconds. Booking pages refresh every 5 seconds. There are no WebSockets.

### Data model

<img width="8191" height="2779" alt="Tumble data model" src="https://github.com/user-attachments/assets/cda78d16-bbfe-4b59-b2c4-2156042f3155" />

The diagram below matches the current [`db/schema.sql`](db/schema.sql), including the tables added since the image above was made:

```mermaid
erDiagram
    building ||--o{ tenant : houses
    building ||--o{ machine : has
    building ||--o{ announcement : posts
    building ||--o{ manager_building : "managed through"
    manager ||--o{ manager_building : manages
    machine ||--o{ maintenance_window : schedules
    tenant ||--o{ booking_hold : "holds while paying"
    machine ||--o{ booking_hold : "is held"
    tenant ||--o{ booking : makes
    machine ||--o{ booking : "is booked"
    booking ||--o| payment : "paid by"
    booking ||--o| booking_cancellation : "cancelled by"
    tenant ||--o{ tenant_points_ledger : earns
    booking ||--o{ tenant_points_ledger : "earns or spends"
    tenant ||--o{ notification : receives
    tenant ||--o{ waitlist_entry : joins
    machine |o--o{ waitlist_entry : "waited for"
    waitlist_entry ||--o{ waitlist_offer : offers
    tenant ||--o{ problem_report : reports
    machine ||--o{ problem_report : "is reported"
    manager ||--o{ manager_notification : "is alerted"
    problem_report ||--o{ manager_notification : alerts
```

Every manager has a home building and can manage more buildings through `manager_building`. The `developer` table stands alone.

<details>
<summary>Original data model from the start of the project</summary>

<img width="500" alt="Original Tumble data model" src="https://github.com/user-attachments/assets/4a7044a4-7c95-4df7-bdc1-f565e853a8ae" />

</details>

## Project layout

```text
backend/     Flask API: one module per area (bookings, cart, waitlist, problems, reports ...)
  tests/     pytest suite
db/          schema.sql (fresh database and sample data), migrate_*.sql (upgrades), reset.sql
frontend/    React app (src/) and the Nginx config used in Docker
docs/        Screenshots, workflow designs and feature notes
```

## Tests and CI

```sh
# Backend, from the repository root
python -m pytest

# Frontend
cd frontend
npm run lint
node --test src/*.test.js
npm run build
```

Most backend tests need a real MySQL server. Without one, they are skipped. Each test creates and drops its own database, so point the tests at a server where root can do that, such as the Compose database:

```sh
TUMBLE_TEST_MYSQL_PORT=3306 TUMBLE_TEST_MYSQL_PASSWORD=<MYSQL_ROOT_PASSWORD> python -m pytest
```

Every pull request runs [GitHub Actions](.github/workflows/python-app.yml) with three jobs:

- **Backend** runs the full pytest suite against MySQL 8.
- **Frontend** lints, tests and builds the app.
- **Docker** starts the whole stack and signs in.

## Team

Tumble was mainly designed and built by:

- **Maryam Ilyas ([013MSI](https://github.com/013MSI)):** set the database and ERD requirements and designed the app's features. Built sign-up, login and accounts; the design system; manager machine and building settings; usage and revenue reports with the 20% commission; booking hours and building time zones; the AI booking assistant; responsive navigation; booking history and cancellations; the developer dashboard; problem reports; and the CI workflow.
- **Fuad Rabbi ([Rabbi-1](https://github.com/Rabbi-1)):** the Flask backend and database connection; the machine, booking, checkout and cancellation APIs; resident booking, payments and history; Docker Compose packaging; the multi-machine cart and check-in; automatic refunds when a machine goes out of order; manager buildings, reports and CSV export; waitlist offers; the Tumble Points interface; announcements; test-card checkout; and the data model diagrams.

With contributions from:

- **Hsaung Eindra Soe ([Hsaung23](https://github.com/Hsaung23)):** the first schema and environment setup, database integration tests, and resident notifications and waitlists.
- **Nadim Siddique ([nadim-sid](https://github.com/nadim-sid)):** the early resident and manager screens, time-based cancellation refunds, and pricing and Tumble Points.
- **Mohamed Ibrahim ([mohamedreda06](https://github.com/mohamedreda06)):** workflow designs, current bookings with check-in and timer, and reporting problems from a booking.
- **Mobin Ahmed ([mobinboy12](https://github.com/mobinboy12)):** the React app scaffold and API connection, multiple buildings per manager, and scheduled maintenance.
