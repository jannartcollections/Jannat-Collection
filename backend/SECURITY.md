# Backend security

Required for deployment: `MONGODB_URI`, `JWT_SECRET` (32+ chars), `CLIENT_URL`, `ADMIN_URL`, `PAYSTACK_SECRET_KEY`, `PAYSTACK_PUBLIC_KEY`, and `PAYSTACK_CALLBACK_URL`.
Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` (12+ characters); startup creates that admin if it does not already exist.
Set `ADMIN_NAME` to customize the seeded admin's display name.
Set production secrets in Render's environment settings; never commit `.env`.
Rotate `JWT_SECRET` in Render and restart the backend to invalidate existing sessions.
All image uploads require an authenticated account.
