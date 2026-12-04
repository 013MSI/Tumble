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
- **Containerization:** Docker (Planned for Extra Credit)

## Team & Work Distribution

Our team will distribute the project work evenly among team members. Each member will contribute to the database design, implementation, testing, and documentation.

We also plan to complete the **Docker extra credit** by containerizing the application and database environment.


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
- View laundry usage
- View revenue and payment reports


## Running Locally

1. **Configure the database connection.** Copy `.env.example` to `.env` in the repo root and fill in the MySQL settings. The backend loads this file automatically.
2. **Create the database** (local MySQL only; skip this if you use the shared database). In the MySQL client as root, with the password from your `.env`:
   ```sql
   CREATE DATABASE IF NOT EXISTS tumble;
   CREATE USER IF NOT EXISTS 'tumble_app'@'localhost' IDENTIFIED BY 'your_password';
   GRANT ALL PRIVILEGES ON tumble.* TO 'tumble_app'@'localhost';
   SOURCE db/reset.sql;
   SOURCE db/schema.sql;
   ```
3. **Start the backend** (http://127.0.0.1:5000):
   ```
   cd backend
   pip install -r requirements.txt
   python app.py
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
<img width="900" alt="Tumble db" src="https://github.com/user-attachments/assets/4a7044a4-7c95-4df7-bdc1-f565e853a8ae" />

### After
<img width="900" alt="Tumble Booking Payment Data Model - Copy-2026-11-15-012353" src="https://github.com/user-attachments/assets/f8ede614-8dda-4120-af62-84bba861a609" />
