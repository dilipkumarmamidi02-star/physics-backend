# PHX Physics Sandbox - Backend API

## Setup

1. Install dependencies:
```bash
npm install
```

2. Create `.env` file (copy from `.env.example`):
```bash
cp .env.example .env
```

3. Fill in your credentials in `.env`

4. Run locally:
```bash
npm start
```

## Deploy to Render

1. Push this folder to a new GitHub repo
2. Create account at render.com
3. New Web Service → connect your repo
4. Add environment variables from .env
5. Deploy!

## API Endpoints

- POST /api/auth/signup
- POST /api/auth/login
- GET /api/auth/me
- GET /api/users
- POST /api/links
- GET /api/links
- PATCH /api/links/:id
- DELETE /api/links/:id
- POST /api/assignments
- GET /api/assignments
- DELETE /api/assignments/:id
- POST /api/submissions
- GET /api/submissions
