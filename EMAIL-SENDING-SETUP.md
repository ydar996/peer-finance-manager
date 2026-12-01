# Send App Email From @peerfinancemanager.com

**What this does:** makes every email the app sends (welcome messages,
loan notices, dues reminders) come *from* your domain, e.g.
`"Canary Demo Cooperative" <notifications@peerfinancemanager.com>`,
instead of the old assurancecooperative@eworkchop.com address.

**What it costs:** $14.88/year (Namecheap Private Email Launch plan).
Free for the first 30 days, so you can test before paying.

**Time needed:** about 20 minutes plus DNS wait time.

---

## Part 1: Create the Mailbox in Namecheap

If you already set up Private Email from the security checklist
(OWNER-ACTION-CHECKLIST.md Part B), skip to step 6.

1. Go to **namecheap.com** and log in.
2. In the top menu click **Email** > **Private Email**.
3. Click **Get Private Email** (or **Order Now**) and pick the
   **Launch** plan: $14.88/year, one mailbox, ten aliases.
4. When it asks for the domain, choose **"Use a domain I own with
   Namecheap"** and pick **peerfinancemanager.com**. Namecheap sets up
   the mail DNS records for you automatically.
5. Check out. The 30-day free trial starts immediately; you only pay
   if you keep it.
6. Back in your account, click **Domain List** in the left menu, find
   **peerfinancemanager.com**, click **Manage**.
7. Open the **Advanced DNS** tab. If you see any rows under
   **Email Forwarding**, delete them so they do not fight the new
   mailboxes. Leave the MX and TXT records Namecheap added alone.
8. Wait until the Private Email status shows **Active** (usually a few
   minutes, can take up to 4 hours). Check under **Email** >
   **Private Email** in the left menu.
9. Click **Manage** next to peerfinancemanager.com to open the Private
   Email dashboard.
10. Click **Create Mailbox**. Type `notifications` as the name, so the
    address becomes `notifications@peerfinancemanager.com`. Set a
    strong password and save it in your password manager. Leave the
    default storage. Click **Save changes**.
11. Log in once at **privateemail.com** with the full address
    `notifications@peerfinancemanager.com` and the password you just
    set. This confirms the mailbox is real and working.

## Part 2: Check the DNS Records

1. In Namecheap, go to **Domain List** > peerfinancemanager.com >
   **Manage** > **Advanced DNS**.
2. Look for the mail records. You should see:
   - **MX Record** pointing to `mx.privateemail.com`
   - **TXT Record** starting with `v=spf1` and containing
     `include:spf.privateemail.com`
3. Look for a **TXT Record** with host like `privateemail._domainkey`
   or `default._domainkey`. If it is missing:
   - In the Private Email dashboard, find **DNS Records** or
     **Email Deliverability** / **DKIM** and copy the TXT value shown.
   - In Advanced DNS click **Add New Record**: Type `TXT`, Host =
     `privateemail._domainkey`, Value = the copied string. Save.
4. These three records are what tell Gmail and Outlook "this mail
   really comes from peerfinancemanager.com" so it does not land in
   spam.

## Part 3: Point the App at the New Mailbox

1. Go to **dashboard.render.com** and log in.
2. Click your **peer-finance-manager** service.
3. Click **Environment** in the left menu.
4. Find each of these variables and click the **pencil/edit** icon next
   to it, or add it with **Add Environment Variable** if missing:

   | Variable | Value to paste |
   |---|---|
   | `SMTP_HOST` | `smtp.privateemail.com` |
   | `SMTP_PORT` | `465` |
   | `SMTP_USER` | `notifications@peerfinancemanager.com` |
   | `SMTP_PASS` | the mailbox password from Part 1 |
   | `SMTP_FROM` | `notifications@peerfinancemanager.com` |
   | `SMTP_FROM_NAME` | `Peer Finance Manager` |

5. **Delete these two variables** (click the variable, then Delete):
   `EMAIL_RELAY_URL` and `EMAIL_RELAY_SECRET`.
   The app prefers the relay whenever those exist, so they must be
   removed for the new mailbox to be used.
6. Click **Save Changes**. Render redeploys the service automatically
   (about 2-3 minutes).

## Part 4: Test It

1. Log in to the admin portal of the Canary Demo Cooperative.
2. Trigger any automated email: send a member a message, or use an
   existing member notice flow. Easiest repeatable test: Admin >
   Users > resend a welcome/set-password email to yourself.
3. Open the received email and check the **From** line. It should read
   `Canary Demo Cooperative <notifications@peerfinancemanager.com>`.
   If it still shows the old eworkchop address, the relay variables are
   still set on Render: go back to Part 3 step 5.
4. Hit **Reply** on that email. The reply should be addressed to the
   Cooperative's admin email, not the notifications mailbox. That is
   the new Reply-To behavior working.

## Part 5: Per-Cooperative Addresses (Optional, Later)

Every Cooperative's mail already shows that Cooperative's name as the
sender. If you later want an org to send from its own *address* (not
just name), the plumbing exists:

1. In the Private Email dashboard, add an alias such as
   `canary` or `assurance` to the notifications mailbox (10 free
   aliases included; they send and receive).
2. As the platform admin, set that org's sender:
   `PUT /api/platform/organizations/{slug}/email-sender`
   with `{ "fromAddress": "canary@peerfinancemanager.com" }`.
   The address stays on your authenticated domain, so mail keeps
   landing in inboxes.

## If Something Goes Wrong

- **Emails say "not configured" or stop sending:** one of the six
  variables in Part 3 is missing or mistyped. `SMTP_PASS` is the most
  common one: it is the mailbox password, not your Namecheap account
  password.
- **Mail lands in spam:** the DKIM record from Part 2 step 3 is missing.
  DNS changes can take a few hours to spread; retest later.
- **Still sending from eworkchop:** `EMAIL_RELAY_URL`/`EMAIL_RELAY_SECRET`
  were not deleted on Render.
- **Login to privateemail.com fails:** wait for the subscription to show
  Active, and log in with the full `notifications@` address, not just
  `notifications`.
