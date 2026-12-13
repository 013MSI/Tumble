# Tumble
CSC33600 Introduction to Database Systems Final Project

## Project Overview

**Project:** Building Laundry Application  
**Product Name:** Tumble

Tumble is an  application that helps apartment buildings manage shared in-building laundry rooms. Residents can view machine availability, book washers and dryers, and pay for their reservations through the app. Property managers can register and manage machines, set pricing and cycle lengths, and access usage and revenue reports.

The application uses a relational database to efficiently organize and store information across multiple related tables.

## Tech Stack

Tumble will be developed using the following technologies:

- **Frontend:** React.js
- **Backend:** Python (Flask)
- **Database:** SQL (Relational Database)
- **Documentation:** Markdown
- **Containerization:** Docker Compose

## Team & Work Distribution

Our team will distribute the project work evenly among team members. Each member will contribute to the database design, implementation, testing, and documentation.

## Problem

Apartment residents often have no way to know whether a laundry machine is available before walking to the laundry room. This can lead to wasted trips, long wait times, and uncertainty about when machines will become available.

Building managers also have limited visibility into machine usage, bookings, and laundry revenue.

Tumble addresses these problems by providing a centralized system for both residents and property managers.


## Solution

Tumble allows:

### Residents
- Create an account associated with their apartment building
- Log in securely
- View available washers and dryers
- Book machines for specific time slots
- Reserve multiple machines when permitted by their booking capacity
- Pay for bookings through the application
- View booking and payment history

### Property Managers
- Register their apartment building
- Add and manage laundry machines
- Set machine prices
- Set cycle durations
- Monitor machine status
- Select a building in **Overview** and use **Announce** to send up to 500 characters to its current residents
- View laundry usage
- View revenue and payment reports

### Developers (the Tumble team)
- See Tumble's net (its 20% commission minus the Tumble Points it pays for), revenue and refunds across every building
- Compare a period with the previous one, by day or by week
- Track active buildings and residents, new sign-ups, and unspent Tumble Points
- Search, sort and export every building, and open one for its managers, machines and chart

There is no developer sign-up. Create an account from the command line; it asks for a name, email and password:

```sh
docker compose run --rm migrate python -m backend.create_developer   # with Docker
python -m backend.create_developer                                   # without Docker
```

Developers log in on the normal login page and land on `/dev`. Buildings and accounts that existed before this upgrade show "Before tracking" as their sign-up date.

### Machine outages

When a manager marks a machine **Maintenance** or **Unavailable**, Tumble cancels all upcoming bookings and unfinished cycles on that machine, including checked-in cycles. Residents get a full simulated refund of the original charge. Other machines in the same checkout keep their reservations. Unpaid holds on the affected machine are released immediately.

The resident bell links each cancellation to **History**, which keeps the reason, simulated cash refund and any points returned. Restoring a machine opens it for new bookings without reinstating cancelled ones.

### Problem reports

On **Machines**, a resident selects **Report a problem** on a machine, picks what's wrong and can add a description. Each manager of that building gets a bell alert linking to **Problems**, which lists reports from all of their buildings. There they can resolve the report or mark the machine out of order, which cancels and refunds its bookings as described above. Marking it out of order keeps the report open until the machine is fixed and the report is resolved. A resident can't repeat a report that is still open.

### Resident notifications, waitlists and rewards

- The bell checks for updates every 20 seconds while a resident page is open. It shows building announcements, upcoming bookings within 30 minutes, check-in reminders during the final three minutes, finished cycles, machine cancellations and live waitlist offers. Opening it marks messages read.
- In **Book**, choose a machine and date. **Join waitlist** appears only when reservations fill all of that machine’s regular start times that day. Temporary holds and maintenance alone do not qualify. Existing lines and offers appear under Current bookings. Residents with older building-wide entries can leave them and select a specific machine and date.
- A cancellation gives the first eligible resident an exclusive hold for up to ten minutes, ending no later than the start time. Opening the offer takes the resident through checkout, with points available and their normal cart preserved. Skipping or timing out passes that time to the next person and keeps the resident eligible for different openings that day.
- **Tumble Points** appear under the resident’s name in the desktop sidebar or at the top of Account on phones and tablets. Select the balance to see its dollar value, progress and recent activity. Completed bookings earn ten points per dollar, rounded down per machine. Checkouts that use points do not earn more points. Each point is worth one cent at checkout.


## Run the demo with Docker

1. Install Docker with Compose v2. If you do not have a `.env` file, copy `.env.example` to `.env` in the repo root.
2. Set `MYSQL_PASSWORD`, `MYSQL_ROOT_PASSWORD`, and `FLASK_SECRET_KEY` in `.env`. Use the original MySQL credentials if reusing a database volume. Docker publishes MySQL on `MYSQL_PORT` by default. Set `TUMBLE_MYSQL_PORT` in the same file to give Docker a separate port, or set `TUMBLE_HTTP_PORT` if port 8080 is taken.
3. From the repo root, build the app and start the stack.

   ```sh
   docker compose up --build --detach --wait
   ```

4. Open [Tumble](http://localhost:8080). For a fresh database, sign in as `james@tumble.test` or `manager1@tumble.test` with the demo password `password123`. The checkout accepts simulated payments.

Compose starts MySQL, runs the database upgrades, and serves the built frontend with Flask behind the same `/api` URL. For an existing database, run from the same Compose project so it uses the existing `tumble_db_data` volume. The upgrade also cancels and refunds eligible bookings on machines already offline. Running it again won't duplicate refunds.

Use `docker compose ps` to check service health, `docker compose logs migrate api web` to troubleshoot startup, and `docker compose down` to stop the stack and keep the database volume.

The default web binding is localhost. For a hosted demo, put the web service behind an HTTPS reverse proxy and set `TUMBLE_SECURE_COOKIES=1`. Use private access for a deployment that contains the seeded demo accounts.

### Optional local HTTPS

For manual test-card checkout over HTTPS, place a locally trusted PEM certificate valid for `127.0.0.1` and `localhost` in `.local-https/localhost.crt` and its private key in `.local-https/localhost.key`. Git ignores this directory. Keep the key private. Compose reads these files without installing certificates on the host.

```sh
docker compose -f docker-compose.yml -f docker-compose.https.yml up --build --detach --wait
```

The override enables secure session cookies and redirects the local HTTP address to [https://127.0.0.1:8443](https://127.0.0.1:8443). Start a new cart there because browser session storage is separate for each origin. Continue to use test card details only.

## Run without Docker

1. **Configure the database connection.** Copy `.env.example` to `.env` in the repo root and fill in the MySQL settings. The backend loads this file automatically.
2. **Initialize a fresh local database.** In the MySQL client as root, with the password from your `.env`:
   ```sql
   CREATE DATABASE IF NOT EXISTS tumble;
   CREATE USER IF NOT EXISTS 'tumble_app'@'localhost' IDENTIFIED BY 'your_password';
   GRANT ALL PRIVILEGES ON tumble.* TO 'tumble_app'@'localhost';
   SOURCE db/schema.sql;
   ```
   Skip this step if the database already exists.
3. **Apply database upgrades and start the backend** from the repository root (http://127.0.0.1:5000).
   ```
   python -m pip install -r backend/requirements.txt
   python -m backend.migrate_db
   python -m backend.app
   ```
4. **Start the frontend** in a second terminal (http://localhost:5173):
   ```
   cd frontend
   npm install
   npm run dev
   ```

The sample data's demo accounts all use the password `password123`; they are listed at the top of the sample data section in `db/schema.sql`.

## Database Design / Data Model
### Before 
<img width="500" alt="Tumble db" src="https://github.com/user-attachments/assets/4a7044a4-7c95-4df7-bdc1-f565e853a8ae" />

### After
<img width="8191" height="2779" alt="Tumble Booking Payment Data Model-2026-12-07-005103" src="https://github.com/user-attachments/assets/cda78d16-bbfe-4b59-b2c4-2156042f3155" />

