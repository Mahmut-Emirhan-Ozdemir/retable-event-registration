# Event Registration (designed for the Retable API)

A small web app designed to use Retable as its database. It takes registrations for community events (a student club, for example), is built to store them in a Retable table, and lets an organiser track attendance from an admin panel.

This project was prepared for an internship application at Retable. It has no external dependencies; it is written with Node.js built-in modules only.

| Registration form | Admin panel |
| --- | --- |
| ![Registration form](docs/registration-form.png) | ![Admin panel](docs/admin-panel.png) |

## Status

**Done**

- Registration form and admin panel (front end + server)
- Retable Public API client (`lib/retable.js`)
- Setup script that creates the project, table and columns in Retable through the API (`scripts/setup.js`)
- Validation, duplicate-registration and capacity checks
- Automated tests (10 tests)
- Demo mode that needs no account

**Not done yet**

- **Connecting to a live Retable account.** So far the app has only been run in demo mode, and the screenshots are from demo mode. The Retable integration code is written and tested against a simulated server built from Retable's API documentation (`test/fake-retable.js`), but it **has not been run against the real Retable API**. Since the API is in beta, small mismatches may show up on the first real connection.

## Features

- Pick an event and register, with remaining seats shown
- Blocks a second registration for the same event from the same email
- Closes registration when an event is full
- Password-protected admin panel: search, filter by event, mark attendance, delete registrations

## Running it (demo mode)

All you need is [Node.js](https://nodejs.org) 18 or newer. No install step and no config file.

```bash
npm start
```

- Registration form: http://localhost:3000
- Admin panel: http://localhost:3000/admin (password: `change-me`)

In demo mode data is kept in memory and is lost when the server stops.

## Architecture

```
Browser (public/)  ->  Node.js server (server.js)  ->  Retable Public API
                             |
                       lib/store.js      data layer (RetableStore / MemoryStore)
                       lib/retable.js    Retable API client
```

- The server talks to the data layer through a single interface. `MemoryStore` powers demo mode and `RetableStore` powers the Retable connection; the server code does not know which one it is using.
- The API key stays on the server and is never sent to the browser.
- To respect Retable's limit of 12 requests per second, the client queues its requests, and the registration list is cached briefly.

### Retable endpoints used by the integration

| Action | Endpoint |
| --- | --- |
| List / create workspaces | `GET, POST /workspace` |
| List / create projects | `GET, POST /workspace/{id}/project` |
| List / create tables | `GET, POST /project/{id}/retable` |
| Table and column info | `GET /retable/{id}` |
| Add columns | `POST /retable/{id}/column` |
| Read rows | `GET /retable/{id}/data` |
| Insert a row | `POST /retable/{id}/data` |
| Update a row | `PUT /retable/{id}/data` |
| Delete rows | `DELETE /retable/{id}/data` |
| Search a column | `GET /retable/{id}/search` |

## Tests

```bash
npm test
```

The tests run against the simulated server and cover the setup script, the shape of request bodies, validation rules, duplicate and capacity checks, admin authorisation and demo mode.

## Connecting it to Retable

These steps have not been verified against the live API yet.

1. Create a file named `.env` in the project folder:

   ```
   RETABLE_API_KEY=your-own-api-key
   ADMIN_KEY=an-admin-password
   ```

   To get an API key: app.retable.io > your name (top right) > **API** tab.

2. Create the table and start the app:

   ```bash
   npm run setup
   npm start
   ```

The setup script writes the table id to `.env` for you. The `.env` file is listed in `.gitignore`, so it is not committed.

## Known limitations

- The Retable connection has not been run against the real API (see Status).
- There is no lock between the capacity check and the insert, so two simultaneous requests could both take the last seat.
- The admin panel uses a single shared password; there are no user accounts.

## Next steps

- Verify the connection with a live Retable account and fix any mismatches
- Read events from a second Retable table instead of `events.json`
- Send a confirmation email after registration (Retable + Make/Zapier automation)
- Export the attendee list as CSV
