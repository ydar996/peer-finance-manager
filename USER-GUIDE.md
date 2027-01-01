# Peer Finance Manager — Complete User Guide

**Simple language · Every feature · Every Cooperative**

This guide explains how to use Peer Finance Manager (PFM) without technical jargon. It applies to **every Cooperative** on the platform. Your data stays in your organization's private account.

**Live app:** https://peer-finance-manager.netlify.app  
**Product page:** https://peer-finance-manager.netlify.app/product  
**Nigeria product page (naira):** https://peer-finance-manager.netlify.app/productngn  
**Brochure (United States):** https://peer-finance-manager.netlify.app/brochure (nav **Brochure**, hero **View Brochure**, then **Download PDF**)  
**Brochure (Nigeria, naira):** https://peer-finance-manager.netlify.app/brochurengn (nav **Brochure**, hero **View Brochure**, then **Download PDF**)  

Both country product pages and brochures list **E-Loan Application/Guarantee/Approval** (member apply, two guarantors, admin review and approve), public **Membership Applications**, **Messages Inbox**, and monthly bank-append import, along with Cooperative Books, statements, and meetings. Brochures keep the original two-page Letter print layout.

Login placeholders use a sample code (`acme`), not a live Cooperative. The app uses a green Plantvest visual theme with Inter and Plus Jakarta Sans, neutral near-black headings, and solid (not translucent) text colors. Signed-in screens use the full width beside the sidebar. Buttons and tabs work the same as before.

---

## Cooperative Country, Membership Amounts, and Welcome Email (November 2026)

- **Country**: Register offers United States and Nigeria. Nigeria links from the `/productngn` page preselect Nigeria. Nigeria displays naira (₦), West Africa (Lagos) time, DD/MM/YYYY dates, Nigerian banks, and Bank Transfer wording. The United States path is unchanged (USD, MM/DD/YYYY).
- **Membership Policy**: Administrators choose the Cooperative's fee model on **Manual Record -> Membership Policy**: **One-Time Registration Fee** (membership fee plus initial contribution, the default used by Cooperatives like Assurance) or **Annual Membership Fee** (a recurring yearly due, used by Cooperatives like Twilight at NGN 150,000 this year). The **Annual Membership Fee Amount** is required: it is the fee charged each year. **Amount by Year** is optional: each row pins a specific year's amount (the current year is prefilled and pinned on save so later base-amount edits cannot alter it), rows show when and by whom they were set, and years without a row use the most recent earlier year's amount. A mid-year vote simply edits that year's row. Every change is appended to **Fee Change History** with the date, the old and new amounts, and who made it: recorded payments are never rewritten. Every amount field shows its formatted currency value (for example `= ₦150,000`) as you type. The **Initial Contribution Amount** is optional: leave it at 0 when the Cooperative does not require a minimum first deposit. The **Registration Fee Amount** may also be set to 0 when the Cooperative charges no one-time fee. Members may pay the annual fee in full or in instalments with no penalty. The Annual Dues section shows each member's Paid/Partial/Unpaid status and outstanding balance for the chosen year, sends reminder emails on demand (**Send Reminders to Members With Unpaid Dues**), and can send them automatically at a chosen frequency (daily, weekly, monthly). Amounts apply to new registrations, fee recordings, and deposit verification only; existing ledger entries are not rewritten. United States defaults remain $100/$100; Nigeria defaults to 50,000/50,000 NGN until the Cooperative confirms its own amounts.
- **Share Capital Accounts**: Also in **Membership Policy**, the **Enable Share Capital Accounts** toggle gives every member a third account for share purchases and redemptions (common for Nigerian Cooperatives, off by default). When on, Share Capital shows on the member profile as a third account card with full history and running balance, as a Members &amp; Accounts table column, on the member's own portal, as a Record tab entry form, as a Cooperative Books total card, and as an import Type (statement rows mentioning "share capital", "share cap", or "share subscription" classify automatically; payment aliases can also default to it). Existing entries stay on the ledger if the feature is turned off again.
- **Loan Accounts**: In **Membership Policy**, the **Enable Loan Accounts** toggle is on by default. Turn it off when your Cooperative does not issue member loans: the Loans tab, the Loans Outstanding and loan-interest dashboard cards, the member Loan Account column and profile loan section, the Record New Loan and Loan Repayment forms, member-portal loan sections, and loan lines on Cooperative status reports all hide. Loan write APIs are also blocked. Existing ledger entries are untouched and reappear if you turn it back on.
- **Welcome Email**: Registering a Cooperative emails the administrator a welcome message with the organization code and sign-in links. The same wording is editable under **Automated Messages** (Organization Administrator Welcome) and every send appears under **Messages -> Email Notices**.

## Table of Contents

1. [Who Signs In Where](#1-who-signs-in-where)
2. [Words We Use](#2-words-we-use)
3. [Members — My Account](#3-members--my-account)
4. [Prospective Members — Apply Without Signing In](#4-prospective-members--apply-without-signing-in)
5. [Staff — Read-Only Access](#5-staff--read-only-access)
6. [Administrators — Overview](#6-administrators--overview)
7. [Cooperative Books Tab](#7-cooperative-books-tab)
8. [Members & Accounts Tab](#8-members--accounts-tab)
9. [Record Tab — Enter Transactions by Hand](#9-record-tab--enter-transactions-by-hand)
10. [Import Tab — Bank Statements and Bulk Data](#10-import-tab--bank-statements-and-bulk-data)
11. [Member Statements (PDF)](#11-member-statements-pdf)
12. [Loans Tab](#12-loans-tab)
13. [Monthly Status Report Tab](#13-monthly-status-report-tab)
14. [Meetings Tab](#14-meetings-tab)
15. [Messages Tab](#15-messages-tab)
16. [Public Pages Tab](#16-public-pages-tab)
17. [Forms & Documents Tab](#17-forms--documents-tab)
18. [Users Tab — Logins and Passwords](#18-users-tab--logins-and-passwords)
19. [Automated Messages Tab](#19-automated-messages-tab)
20. [Subscription Tab](#20-subscription-tab)
21. [Common Monthly Workflows](#21-common-monthly-workflows)
22. [Fix a Misclassified Bank Entry](#22-fix-a-misclassified-bank-entry)
23. [When Numbers Look Wrong](#23-when-numbers-look-wrong)
24. [Common Problems](#24-common-problems)
25. [Maintenance Tab (Backup, Restore, Profile Tools)](#25-maintenance-tab-backup-restore-profile-tools)
26. [Offline App on Your PC](#26-offline-app-on-your-pc)
27. [Getting Help](#27-getting-help)

---

## 1. Who Signs In Where

| Role | URL | What you enter |
|------|-----|----------------|
| **Member** | `/member` | Organization code, **username**, password |
| **Staff** | `/staff` | Organization code, email, password |
| **Administrator** | `/admin` | Organization code, email, password |
| **New Cooperative** | `/register` | Enter the Cooperative name, confirm it is correct, then PFM generates the organization code. Copy the code or save it to your device. Select the country of business location, then add the administrator email and password. After create, you go to `/admin` with that code already filled in. |

**Tip:** If Sign In seems to do nothing, hard-refresh the page (**Ctrl+Shift+R** on Windows). The first visit after idle can take up to 30 seconds while the server wakes up.

Members and staff **cannot** use each other's login page. Each Cooperative has its own organization code. New Cooperatives get a generated code after they confirm the Cooperative name. Member welcome emails and sign-in links include that code so the Organization Code field is filled in.

---

## 2. Words We Use

| Term | Plain meaning |
|------|----------------|
| **Cooperative** | Your member-owned organization (the group using PFM). |
| **Contributions Account** | A member's savings/contribution balance (deposits, withdrawals, distributions, fees). |
| **Share Capital Account** | A member's purchased shares minus redemptions. Only visible when the Cooperative enables Share Capital in Membership Policy. |
| **Loan Account** | Money a member borrowed and is paying back (separate from Contributions). |
| **Cooperative Books** | The treasurer's view of all income, expenses, bank balance, and member totals. |
| **Ledger** | The official list of all money movements in your Cooperative. |
| **Full Ledger Refresh** | Replace all bank-imported rows from a master file. **Advanced** — not for normal months. |
| **Import New Bank Activity** | Add **only new** rows from a bank statement. **Normal monthly workflow.** |
| **Skipped** | A bank line already in the ledger; PFM will not add it again. |
| **New** | A bank line not yet in the ledger; PFM will add it when you click **Add New Transactions**. |
| **Review** | PFM needs you to set **Type** and **Member** before it can add the row. |
| **Category** | How a member transaction is classified (Member Deposit, Loan Repayment, etc.). |
| **Reclassify** | Change the Category of one existing row. |
| **Split** | Divide one payment into two or more parts (e.g. part loan, part contribution). |
| **Master ledger file** | Your reconciled historical spreadsheet through a past date (used for Full Ledger Refresh). |
| **Pending Approval** | A membership applicant not yet active on **Members & Accounts**. |
| **Former Member** | Resigned, Deceased, Expelled, or Suspended: off the active list and member emails; ledger history kept. |
| **Membership Status** | Admin-selected type: Active, Resigned, Deceased, Expelled, or Suspended. |
| **Country** | Sets currency, time zone, and statement date order for your Cooperative. United States is the default (US dollars, MM/DD/YYYY). Nigeria uses naira and DD/MM/YYYY. |

---

## 3. Members — My Account

### Sign in

1. Open **https://peer-finance-manager.netlify.app/member**
2. Enter your **Organization Code**, **Username**, and **Password** (from credentials your Cooperative sent). If you opened a welcome or sign-in link from your Cooperative, the organization code is already filled in.
3. Click **Sign In**.

First-time users must change the temporary password when prompted.

### What you can do

| Section | What it shows |
|---------|----------------|
| **My Profile** | Your biodata (mostly read-only; contact the Cooperative to change other fields). |
| **Emergency Contact** | View or update your emergency contact. |
| **Profile Photo** | Upload or change your photo. |
| **Contributions Account** | Balance and transaction history with running balance. |
| **Share Capital Account** | Balance and share purchase/redemption history with running balance. Shown only when your Cooperative enables Share Capital. |
| **Loan Account** | Each loan you have; expand to see repayments and balance after each payment. Paid loans are collapsed by default. Use **Download PDF** or **Download Excel** for the repayment plan, and **Download Monthly Statement** for activity. |
| **Loan Terms to Review** | After you apply, your Cooperative sends a repayment schedule. The easiest place to Accept or Reject is the inbox notice. This card is a backup view of the same schedule, with **Download PDF** and **Download Excel** for the repayment plan. |
| **Apply for a Loan** | Submit a loan application. Applications without a term default to 12 months. |
| **Monthly statement PDF** | Download your contributions statement. |
| **Messages** | Button above performance reports. Opens your inbox (separate page) to read admin messages and send messages to the Cooperative admin. Flashes **Unread Messages** when something is new. |
| **Cooperative Status Reports** | Cooperative summary PDF when the administrator publishes it (dated the day it was published, or month-end when auto-generated). |
| **Cooperative Meetings** | Meeting date, time, location, and agenda when announced (email too, if configured). |

### Messages inbox (members)

1. On **My Account**, tap **Messages** (or **Unread Messages** when the badge flashes).
2. You leave My Account and open a dedicated **Messages** inbox: list newest conversations first.
3. Tap a conversation to read it full-width (comfortable on phones). Use **Back to Inbox** for the next one, or **Back to My Account** when finished. Deposit and loan repayment acknowledgements, loan payment due notices, loan repayment terms, loan approval notices, and loan disbursement notices also appear here. Loan repayment terms show a short summary and a stacked schedule: due date and payment on the first line, principal and interest on the line below, with **Accept Terms** and **Reject Terms** on that same notice. After the loan is disbursed, that same inbox notice is replaced with the repayment plan and **Download Repayment Plan (PDF)** / **Download Repayment Plan (Excel)**. Tap either one to save that file to your device. Those buttons are also on **My Account → Loan Accounts**.
4. Use **Message Cooperative Admin** to start a new conversation with your administrator. You can also reply inside an open conversation.

When email is configured, you may also get an email tip that a new portal message is waiting.

### On a phone

- Use the **power icon** (top right) to sign out.
- Transaction tables hide **Description** by default. Tap **Show Descriptions** if you need full detail.
- Swipe sideways on wide tables if needed.
- Prefer the **Messages** inbox for reading long notes (minutes, action items); it is built for mobile reading.
- Open the loan terms inbox notice to Accept or Reject without leaving Messages. Each installment shows Due Date, Payment, Principal, and Interest without sideways scrolling.

---

## 4. Prospective Members — Apply Without Signing In

Your Cooperative can share public pages (no login):

| Page | Typical URL |
|------|-------------|
| **About Us** | `/c/{your-org-code}/about` |
| **Bylaws** | `/c/{your-org-code}/bylaws` |
| **Apply for Membership** | Linked from About Us or Bylaws |

On a phone, rotate to **landscape** for a wider signature area. The page header and footer hide automatically while you sign. After signing, scroll **inside the form** to reach Submit (the embed stays viewport-sized so the page does not stretch with a large empty gap).

After you submit an application, it goes to administrators automatically.

---

## 5. Staff — Read-Only Access

1. Open **https://peer-finance-manager.netlify.app/staff**
2. Sign in with organization code, staff email, and password.
3. You can **view** Cooperative data. You **cannot** change anything.

### Executive Committee members — dashboard-only access

Members assigned an exco role **with the dashboard grant** can sign in on
the admin portal (**https://peerfinancemanager.com/admin**) with their
member credentials. They see only two things: the **Cooperative Books**
dashboard and the **Executive Committee** organogram. Nothing else, and
they cannot change anything. The grant ends automatically when their
tenure ends (or when the admin removes it).

---

## 6. Administrators — Overview

### Sign in

1. Open **https://peer-finance-manager.netlify.app/admin**
2. Enter organization code, admin email, and password. After you register a Cooperative, the organization code is already filled in.
3. Click **Sign In**.

The top-right shows your **role** (Administrator, Staff, or Member) and your name or email. It does not repeat the role word as the name. After you sign in, tables and cards use the full width beside the sidebar (they are not locked to a narrow center column).

### Admin tabs at a glance

| Tab | Use it for |
|-----|------------|
| **Cooperative Books** | Dashboard: income, expenses, bank balance, member totals. Click any card for detail. |
| **Members & Accounts** | Member list, profiles, balances, photos, reclassify/split transactions. |
| **Loans** | Loan portfolio, repayments, loan PDFs, loan agreements. |
| **Record** | Register members, post contributions, fees, loans, expenses by hand. |
| **Import** | Bank statements, bulk spreadsheets, Full Ledger Refresh (advanced). |
| **Status Report** | Cooperative performance PDF; publish to members (manual reports dated today; auto reports dated month-end). |
| **Meetings** | Schedule meetings; email and portal announcements. |
| **Messages** | Compose, **Inbox**, **Sent**, and **Email Notices** (exact wording of automatic notices, plus recipients). |
| **Public Pages** | Publish About Us and Bylaws for prospective members. |
| **Forms & Documents** | FlexxForms setup; review and approve membership applications. |
| **Subscription** | PFM platform billing (Stripe or check). |
| **Executive Committee** | Assign exco roles (President, Treasurer, etc.) to members, set tenure, and see the organogram at a glance. Manage Role Titles lets you add your own roles; custom titles used on a position are saved automatically. |
| **Users** | Member logins, staff accounts, download credentials. |
| **Automated Messages** | View and edit the wording of emails members receive automatically. |
| **Maintenance** | Download/restore database backup; normalize profiles; upload loan reference workbook. |

Most sections use **expandable panels** (click the header to open). You only open what you need.

*The old **Statements** tab was retired: members self-serve statement PDFs in **My Account**, and admins download per-member PDFs from the member profile's **Contributions Account** panel.*

---

## 7. Cooperative Books Tab

The home dashboard for treasurers.

### Summary cards

Click any card to see a detailed table. Common cards:

| Card | Meaning |
|------|---------|
| **Ledger Checking Balance** | Bank balance from imported/manual ledger activity. |
| **Bank Reconcile Status** | **Reconciled** when live ledger still matches the last successful bank import; **Out of Sync** if the cash balance at the verified date drifted. A **Split** can raise the internal row count by 1 while the bank balance stays the same; the app realigns that row count when the balance still matches. **Not Verified** until the first post-deploy import. |
| **Member Contributions Accounts (Total)** | Sum of all member contribution balances. |
| **Member Share Capital (Total)** | Sum of all member share capital balances. Shown only when Share Capital is enabled. |
| **Member Contributions & Withdrawals** | Contributions minus withdrawals (excludes distributions and fees). |
| **Registration Income** | Membership fees collected. |
| **Cooperative Expenses** | Operating costs. |
| **Distributions Paid** | Profit/interest paid to members. |
| **Cooperative Net Income** | Income minus expenses. |
| **Loans Outstanding** | Principal still owed on active loans. |
| **Cooperative Investments** | Money currently placed outside the Cooperative's own bank accounts: placements minus returns, so rollovers and internal transfers between your own accounts do not inflate the total. It does not include holdings already inside your own accounts (for example a fixed deposit balance that shows under bank balances). |
| **CD Account / Expected CD Interest** | Certificate of deposit balance and interest (if used). **Open Record** on either card goes to **Record → CD Account Balance and Term** to update the balance or a new/rolled-over term. |
| **Active Members/Profiles** | Active members only (profiles on file / member accounts). Resigned, Deceased, Expelled, and Suspended are excluded; the card notes how many former members are not counted. |

Click **Refresh** to reload after imports or manual entries. **Bank Ledger Rows** (button at the top of the tab) opens the full imported bank ledger, including rows with no member attached; admins can **reclassify a row's Category or Split it** there, and the Cooperative Investments, Cooperative Expenses, and Other Cooperative Income detail views have the same controls. Every card detail table ends with a **Total** row (net position for Investments, per-column totals where a view shows several money columns).

---

## 8. Members & Accounts Tab

### Find a member

- Search by **name** or **member number** (e.g. AIC-001).
- Click a row to open the member's **account details page**: biodata, contributions, share capital (when enabled), and loan accounts fill the window.
- Clicking the **Contributions Account**, **Share Capital**, or **Loan Account** cell opens the detail straight on that account section.
- Use **Back to Member List** at the top of the profile to return to the full list. The list keeps the last selected row highlighted.
- Default list shows **Active** members only.
- Turn on **Show Former Members** to see Resigned, Deceased, Expelled, or Suspended accounts (ledger history still available).

### Member profile sections

| Section | Contents |
|---------|----------|
| **Membership Biodata** | Name, contact, address, joined date, etc. |
| **Membership Status** | Collapsed by default. Expand to set status **type** (Active, Resigned, Deceased, Expelled, Suspended). |
| **Contributions Account** | Balance and transaction history. |
| **Share Capital** | Balance and share purchase/redemption history. Shown only when Share Capital is enabled. |
| **Loan Account** | Active and paid loans with repayment history. |
| **Upload Photo** | Admin can add or change profile photo. |

**Pending Approval** applicants do **not** appear here until you click **Accept Member** (see [Forms & Documents](#17-forms--documents-tab)).

### Membership ends (resign, death, expulsion, suspension)

Membership does not only end by resignation. Admins choose the **status type** that matches how membership ceased:

| Status Type | Typical use |
|-------------|-------------|
| **Resigned** | Written resignation (e.g. Assurance bylaws Art. 4.1). |
| **Deceased** | Membership ends on death (Art. 4.2). |
| **Expelled** | Expulsion after required notice and vote (Art. 4.3). |
| **Suspended** | Suspension under expulsion/suspension procedures. |
| **Active** | Only for current active members. **Cannot** restore a former membership to Active. |

**Procedure (example: Sonia Udom cash-out / resignation at Assurance):**

1. Settle the Member Account (withdrawal / payout; clear loans and debts).
2. Keep written resignation (or other governance record) on file outside the app as required by bylaws.
3. Open **Members & Profiles** → select the member → expand **Membership Status** → choose the correct **Status Type** (e.g. **Resigned**), optional effective date and note.
4. Optionally attach a **Resignation/Termination Document** (PDF or image of the written notice) → **Update Membership Status**.
5. Later, use **Download Document** on that form to retrieve the file on record.

**What the system does:**

- Removes them from the default **active** member list and **Active Members/Profiles** dashboard count.
- Keeps their ledger history (do **not** delete the member).
- Stores the uploaded notice (PDF/JPEG/PNG/WebP/GIF) on the member profile.
- Blocks **all active-member benefits**: member portal, emails, statement downloads, new loans, guarantor roles, contributions, distributions, registration fees, and login provisioning.
- Still allows **withdrawals** and **loan repayments** so accounts and debts can be settled.
- Bank import can still match their name for historical ledger accuracy.
- **No restore:** this membership cannot be set back to Active.

**If the person returns later:** Register them as a **new member** (new member number, new account history). Do not reopen the old membership. Use **Show Former Members** only to view the closed historical account.

### Register a new member from here

Click **Register Member** (shortcut to the **Record** tab).

---

## 9. Record Tab — Enter Transactions by Hand

Use **Record** for one-off entries. Use **Import** when you have a bank file or spreadsheet.

Each form is collapsed until you expand it.

| Section | When to use it |
|---------|----------------|
| **Register New Member** | Add a member to the ledger; optional biodata and $100 registration fee. Includes **Gender** (Male, Female, Decline to Specify). **State** is a searchable list (US states, or Nigerian states plus FCT). |
| **Update Member Profile** | Change phone, email, address, gender, emergency contact, etc. **State** is the same searchable list. You can still type a custom value. |
| **Registration Fee** | Post the one-time $100 fee for an existing member. |
| **Current Bank Balance** | Update checking balance from a bank statement (reference point). |
| **CD Account Balance and Term** | Update CD balance from a bank statement, and enter term details when a CD is new or rolls over (beginning balance, annual rate, APY, renewal date, maturity date, term length). Nigeria-based Cooperatives see this card as **Fixed Deposit Account Balance and Term**. From Cooperative Books, **Expected CD Interest** → **Open Record** opens this form. |
| **Member Contributions Account** | Post a **Contribution** or **Withdrawal** for one member. |
| **Member Share Capital Account** | Post a **Share Purchase** or **Share Redemption** for one member. Shown only when Share Capital is enabled in Membership Policy. |
| **Cooperative Investment** | Record an investment **Placement** (money out) or **Return/Income** (money in) against a named investment account. Pick an existing account or choose **+ New Investment Account** to create one inline. |
| **Investment Accounts** | Name and manage the Cooperative's investment accounts (fixed deposits, ventures, etc.). Imported ledger rows auto-group into accounts named after their descriptions; rename them here (renaming updates matching ledger descriptions). The **Reclassify Ledger Entries** table moves any entry to a different account. Accounts with entries cannot be deleted; reassign the entries or set Active To first. |
| **Member Distribution** | Credit one member with profit/interest (distribution). |
| **Bulk Distribution (Excel)** | Upload a sheet with member names and amounts for a batch distribution. |
| **New Loan** | Create a loan (borrower, two guarantors, principal, rate, term). |
| **Loan Repayment** | Record a payment against a specific loan. |
| **Cooperative Expense** | Record an operating expense (category, description, amount, date). |
| **Recent Expenses / Recent Distributions** | Quick view of latest entries. These lists sit in the main Record column under the forms (not in the left jump list column). |

Every form has its own **Save** or **Record** button. Changes apply immediately when you submit.

---

## 10. Import Tab — Bank Statements and Bulk Data

**Prefer xlsx?** Upload and download xlsx throughout; csv is optional and used for bank statement exports.

### A. Import New Bank Activity (normal monthly workflow)

**Use this every month** (and anytime you want interim balance updates).

Upload a **cumulative** bank export: **period start through today**. PFM skips rows already imported and adds only **New** ones.

1. Open **Import** → expand **Import New Bank Activity**.
2. Choose **Bank Account** (full-width dropdown of this Cooperative's active bank accounts).
3. **Choose File** for a `.csv`, `.xlsx`, or `.ofx`/`.qfx` statement.
4. Click **Preview**.
5. Review the table:

| Status | Meaning |
|--------|---------|
| **New** | Will be added. Fix **Type** and **Member** dropdowns if wrong. |
| **Skipped** | Already in the ledger. Safe to ignore on re-upload. Notes stay blank; PFM will not add the row again. |
| **Review** | Confirm the row. Change **Type**/**Member** if wrong, or click **Approve as Is** (or **Approve Suggested Rows**) when the suggestion is already correct. |

If a loan was already approved, an outflow that matches that approved amount is typed as **Loan Disbursement** and linked to that member. After **Add New Transactions**, that loan appears on **Loans** and on the member's loan account.

6. Read the **balance check** line:
   - **Red Blocked:** fix the issue before applying (see [When Numbers Look Wrong](#23-when-numbers-look-wrong)).
   - **Green note** (ledger above statement beginning): normal for re-uploads; duplicates will be Skipped.
7. Click **Add New Transactions**.
8. Members whose **Member Deposit** or **Loan Repayment** rows were added receive an acknowledgment for that payment date in the member portal inbox (and by email when email is configured). One notice per member, listing each item. This happens automatically for every Cooperative. Re-uploading the same file does not send again (those rows are Skipped). **Full Ledger Refresh** does not send these notices. Admins can re-read the exact copy under **Messages → Sent** and **Email Notices**.
9. Check **Cooperative Books** : **Bank Reconcile Status** should show **Reconciled** after a successful import.

When you leave **Import** (any other tab), the last preview, chosen file, and status clear. Coming back starts a new upload session.

**Re-upload the same file anytime.** Duplicates are never added twice.

### B. Bank Accounts and Import Settings (first-time setup)

Click **Bank Accounts and Import Settings** (the whole row is the control; the chevron is on the right). **Registered Bank Accounts** opens with it.

Add accounts one at a time with **Add Bank Account**, or load them all at once with **Bank Account Import Template**: download the CSV or xlsx, fill one row per account (only **Account Label** is required; Account ID and Account No are your own code and the bank-issued number), then upload it. The xlsx includes a **Banks** sheet listing recognized institutions, and short names like "GTBank" resolve to the canonical name automatically. Rows matching an existing account are skipped. To remove an account, open **Edit Selected Account** and click **Delete Selected Account**: only accounts with no ledger transactions can be deleted; for accounts with history, set an **Active To** date to retire them instead.

1. **Registered Bank Accounts** — see your accounts.
2. **Add Bank Account** — label, institution (searchable bank names for your Country), currency (USD for United States, NGN for Nigeria), statement format.
3. **Edit Selected Account** — institution, format, active dates, and:
   - **Classification Rules** — keywords PFM uses to recognize contributions and loans on bank lines.
   - **Payment Name Mappings** — map Zelle/bank names (United States) or bank transfer names (Nigeria) to members. Set **Default Type** when the bank line has no keyword (e.g. payer name only → Loan Repayment). PFM also learns the name on a deposit after it attaches, and matches a unique first name (for example Olayemi on Zelle to Olayemi Daramola on the books).

Nigerian statements that use Trans Date/Narration/Debit/Credit are auto-detected and read as **DD/MM/YYYY**. United States Date/Description/Amount files still use **MM/DD/YYYY**. You can confirm the date order under Bank Accounts and Import Settings.

Pick the correct bank account before each import.

### C. Other import sections (use when needed)

| Section | Purpose |
|---------|---------|
| **Download Import Template** | Blank CSV/xlsx for manual transaction lists. |
| **Cooperative Spreadsheet** | Bulk load contributions, withdrawals, fees, distributions. |
| **Member Import Template** | Bulk-create member accounts from a spreadsheet (existing members onboarding). Only First Name and Last Name are required. |
| **Membership Applications (WPForms CSV)** | Import biodata and payment names from a CSV export. |
| **Loan Repayment Schedule** | Upload installment schedule for a specific loan. |
| **Full Ledger Refresh (Advanced)** | Rebuild **all** bank-imported rows from a master ledger file. **Not for monthly use.** |

#### Member Import Template (onboarding existing members)

For a Cooperative moving onto PFM with members already on its books:

1. Expand **Member Import Template** and click **Download Member Template (Xlsx)** (CSV also available).
2. Fill one row per member. **First Name** and **Last Name** are required; every other column (Member No, Middle Name, Gender, Date of Birth, Email, Phone, Address, City, State, Postal Code, Country, Next of Kin, Joined Date, Membership Fee Paid, Opening Deposit, Notes) is optional. Fill **Member No** to keep your Cooperative's own numbering; leave it blank to have numbers assigned automatically, continuing whatever numbering your members already use.
3. Upload the completed file and click **Import Members**.

Results show how many accounts were created, skipped, or failed, with a row-by-row reason. Member numbers are assigned automatically. Rows whose name or Member No already exists are skipped, never duplicated. Dates use your Cooperative's date format (DD/MM/YYYY for Nigeria). Amounts are plain numbers in your currency. No membership fee transaction is recorded on import; the optional **Membership Fee Paid** column only marks the flag, and **Opening Deposit** records the member's starting contribution balance.

### D. Full Ledger Refresh (advanced only)

Use when the **base ledger is wrong** or you are rebuilding from your master historical file.

1. Expand **Full Ledger Refresh (Advanced)**.
2. Choose master ledger `.csv` or `.xlsx`.
3. Click **Preview** — check row count and ending balance.
4. Click **Import Bank Ledger**.
5. Optionally **Download Csv Ledger** / **Download Xlsx Ledger** from live books.

**Standard two-step reset** (any Cooperative):

1. **Full Ledger Refresh** with master file (historical through your last reconciled date).
2. **Import New Bank Activity** with the current month's cumulative bank export.

No special scripts required: both steps are in the admin UI.

---

## 11. Member Statements (PDF)

Members generate their own statements on demand: no workbook or admin step needed.

**Members:** on **My Account**, pick a month under **Monthly statement PDF** and download the Contributions Account statement. Each loan on **Loan Account** also offers a per-loan **Download Monthly Statement**.

**Admin/staff:** open the member's profile on **Members & Accounts**, expand the **Contributions Account** card, pick a month (or **Full History**), and click **Download Statement (PDF)**. Works for former members too, for the books.

**Loan statements:** use **Statement** on the **Loans** tab or on the member's **Loan Account** profile (one PDF per loan). That PDF is activity (disbursements and repayments), not the repayment plan.

**Repayment plan (PDF or Excel):** after terms exist, download **Download PDF** or **Download Excel** from **Forms & Documents → Loan Applications**, the member **Loan Terms to Review** card (or inbox notice), and each open loan on **Members & Accounts → Loan Account** or **My Account → Loan Account**. The file lists each installment's due date, payment, principal, interest, and remaining balance. First repayment is 30 days after disbursement.

---

## 12. Loans Tab

View the full **Loan Portfolio**. Each **Loan** label stays on one line (Loan 1, Loan 2). If the table is wider than the window, scroll sideways.

| Column | Meaning |
|--------|---------|
| **Principal / Repaid / Outstanding** | Loan amounts and progress. |
| **Repayments** | Open repayment history. |
| **Statement** | Generate the activity PDF (disbursements and repayments). |
| **Repayment Plan** | Open the loan row for **Download PDF** and **Download Excel** (due dates, principal, interest, and balance). Same buttons are on the member profile **Loan Account** and on **Forms & Documents → Loan Applications**. |
| **Agreements** | Create guarantor or borrower agreements (FlexxForms). |

### Loan Payment Policy (Admin)

Under **Loans → Loan Payment Policy**, choose how repayment timing works for **new loans only**:

| Mode | Behavior |
|------|----------|
| **Flexible: Pay Within Loan Term (No Late Fee)** | Default. Payments apply to the agreed schedule whenever they arrive during the loan term. No late fee. |
| **Strict Timelines: Late Fee When Past Due** | Admin sets interest terms and a schedule with due dates (New Loan or Import Schedule). A payment after its due date adds a flat late fee (default **$25**, editable) in addition to the expected installment. |
| **Annual Interest Rate (%)** | Rate used to build repayment schedules for new loan applications (default **8%**). Change it here any time; existing loans keep the rate they were started under. |

Changing the toggle or rate does **not** change past loans. Each loan keeps the policy in effect when it was started.

Create new loans on the **Record** tab → **New Loan**.

Record repayments on **Record** → **Loan Repayment**, or via bank import when classified as **Loan Repayment**.

**Due Date Emails:** First repayment is due 30 days after the disbursement date. Later payments fall on that same calendar day each month (for example disbursed 10/25, first due 11/24, then the 24th each month). On that due date, each borrower is emailed the payment amount due and the outstanding loan balance. If a **Loan Repayment** for that installment is already on the books (bank import or Record), that member is not emailed or messaged. If they have already sent the payment but it is not yet confirmed, the notice says to disregard it pending bank reconciliation. After the repayment is confirmed, they receive the usual payment acknowledgment with the transaction date. Admins can open **Automated Messages** at any time to adjust this wording.

---

## 13. Monthly Status Report Tab

Cooperative-wide performance PDF for members.

| Action | What it does |
|--------|--------------|
| **Generate Report** | Build PDF from current ledger **as at today**. |
| **Send Preview to Admin Only** | Emails the report announcement to your administrator account only: check rendering and figures before members see anything. The panel shows when a preview was sent and to whom. |
| **Publish to Members** | Makes this month's report visible on member portals, dated **today**. If the draft was stamped as month-end (or another day), it is rebuilt as at today before publishing. If no admin preview was sent for the current draft, you are asked to confirm first; regenerating the report resets the preview so a fresh check is required. Scheduled month-end auto-publish is unaffected. |
| **Preview Report** | Open the generated PDF in a new browser tab to inspect it before publishing. |
| **Download PDF** | Save a copy locally. |
| **Unpublish** | Remove from member view. |

**Organization & Report Settings** (admin):

- Cooperative **time zone** (default Pacific for United States).
- **Country**: United States (US dollars, current workflows) or Nigeria (naira, Lagos time, DD/MM/YYYY statement dates). Existing ledger amounts and bank accounts stay as stored.
- **Auto-generate** and **auto-publish** at month-end (on by default). Those scheduled reports are dated the **last calendar day** of the month.
- Manual **Generate Report** / **Publish to Members** are dated **the day you run them**.
- Optional organization website on the cover.

**Operational Expense Labels:** assign report labels to expense lines so the PDF groups them cleanly. Rows without a label count as **Other** automatically. Dropdown defaults: Bank Fees, Administrative, Technology, Meeting/Event, Professional Services, Insurance, Wages and Salaries, Other. Use **Add Report Label** or **Add New Label…** in a row to create another label; new labels stay available for every expense.

---

## 14. Meetings Tab

| Action | Steps |
|--------|-------|
| **Schedule a meeting** | Expand **Schedule a Meeting** → title, date, time, location, agenda → **Save Draft** → announce when ready. |
| **Member view** | Announced meetings appear on every member's portal. |
| **Email reminders** | Configure under **Meeting Reminder Settings** (requires email setup). |
| **Email Send Audit** | **Refresh Audit** then **View Message** to open that send in a new tab. Read the exact wording and which members were sent or failed, then close the tab. The same history is also on **Messages → Email Notices**. |
| **Automated Messages** | Open the **Automated Messages** tab to view every automatic email and adjust the subject or wording. |

---

## 15. Messages Tab

Two-way messaging for **every Cooperative** (not email-only broadcasts). Messages live in the portal so members can re-read them later. When email is configured, recipients also get a short email that a new portal message is waiting.

Admins compose in a **rich text box**: paste from Microsoft Word and keep basic formatting (headings, bold, italics, lists). Optional **attachments** (PDF, images, Word) are viewable or downloadable in the member inbox.

| Folder | What you see |
|--------|----------------|
| **Inbox** | Messages members sent you, system notices, and replies to notes you sent. |
| **Sent** | Portal messages this Cooperative sent to members (minutes, notes, deposit/loan repayment acknowledgements, loan payment due notices, loan repayment terms, loan approval notices). |
| **Email Notices** | Automatic notices (loan repayment terms, loan application approved, loan payment due, deposit confirmed, loan repayment confirmed, share capital received, meetings, reports) with the exact wording each member received and send status. |

| Action | Steps |
|--------|-------|
| **Send formatted minutes to everyone** | **Messages** → **Compose** → **All Members** → paste from Word (or type) into **Message** → optional format toolbar (Bold/Italic/lists/Heading) → attach PDF if you want figures preserved exactly → **Send Message**. The send then appears under **Sent**. |
| **Send to one member or a group** | Choose **Selected Members**, tick the names (or **Select All**), then send. Example: action items after a meeting. |
| **Attachments** | PDF and images open in the browser (**View**). Word (.docx) is downloadable. Up to 8 files, 12 MB each. |
| **Read replies** | Open a conversation in **Inbox**. Formatted body and attachments appear. Reply at the bottom (admins may paste from Word and attach on reply too). |
| **See what was sent** | Open **Email Notices**, then **View Message**. Each send opens in a new tab with the exact copy each member received, plus Sent/Failed. Close the tab when you are done. The same notice is in **Sent** and in the member portal inbox. |
| **Member → admin** | Members use **Messages** on My Account → **Message Cooperative Admin**. |

**Tip for Word minutes with figures:** Paste the text into Messages for a readable summary, and **Save as PDF** + attach for the full document with images. Ampersands (`&`) and other punctuation stay as you typed them. No Markdown tools required.

**Note:** Only members who already have a portal login can receive inbox messages. Create logins on the **Users** tab first.

---

## 16. Public Pages Tab

Publish content for **prospective members** (no login required). Available to every Cooperative admin under **Public Pages**.

| Section | Options |
|---------|---------|
| **About Us Page** | Expand **About Us Page**, paste plain text from Word or a PDF (PFM formats headings and lists), upload images, or link to an external About URL. Toggle **Publish**. Click **Save About Page**. |
| **Bylaws Page** | Expand **Bylaws Page**, paste plain text (OCR word-split cleanup + **Article** heading formatting), optionally upload a PDF for download/viewing, or link to an external bylaws URL. Toggle **Publish**. Click **Save Bylaws Page**. |

**What the app does and does not do:** Paste text works for any tenant. Uploading a Word or PDF file does **not** auto-extract a full formatted page the way Messages handles Word paste; copy text from the document into the textarea, or keep a PDF as an optional attachment on Bylaws. To change a few words later: open the same section, edit the text, then Save.

Public links appear at the top of this tab to copy and share.

---

## 17. Forms & Documents Tab

### FlexxForms integration

- **Open FlexxForms** to build membership and loan forms.
- **Load Forms & Documents.** Each published form appears once: membership forms under **Membership Form**, loan forms under **Loan Form**.
- Click **Use as Membership Application** or **Use as Loan Application** on that row. A form cannot be linked as both.
- Click **Save Form & Document Ids**.

### Link a loan form to Apply for a Loan (member portal)

1. Publish the loan application form in FlexxForms (standalone public form).
2. In PFM **Forms & Documents**, click **Load Forms & Documents**.
3. Click **Use as Loan Application** on the loan form row (or paste the UUID into **Loan Form Id**).
4. Click **Save Form & Document Ids**.
5. Members see **Apply for a Loan** on **My Account** and can submit the form.

Completed submissions appear under **Loan Applications** on the same tab. They are **not** loans yet until the member accepts terms and you approve them. Approved and rejected applications move into a collapsed **Concluded Loan Applications** section; expand it to view the history or download past repayment plans.

### Loan applications workflow

1. Member submits via **My Account → Apply for a Loan**. If the form has no term, PFM uses **12 months**.
2. Application appears under **Forms & Documents → Loan Applications** (answers are stored and retrievable).
3. Open **Offer Repayment Terms**, confirm borrower, amount, term, and start date, then **Preview Schedule** and **Send Terms to Member**. The schedule uses the Cooperative **Annual Interest Rate** (default 8%). For amounts above the borrower's contributions, pick the two guarantors (prefilled from the application; name matching tolerates reversed order, nicknames, middle names, and small typos). The preview shows a **Deposit Coverage Verified** block recording each party's contributions and that the combined total covers the loan. **Preview Signing Documents** renders each signature document (the Loan Agreement, plus one Guaranty per guarantor) with its prefilled fields highlighted and its signers listed, so you can check exactly what each signer will receive before anything is sent.
4. The member receives an email and a portal inbox notice. They review each installment (due date, payment, principal, and interest) on that notice and tap **Accept Terms** or **Reject Terms** there (no extra page).
5. **Terms Accepted** lets you **Approve Loan**. **Terms Rejected** shows on the loan applications list so you can offer new terms or reject the application. The **Loans** tab banner notes applications ready to approve.
6. If the requested amount is covered by the member's contributions account, no guarantor is required. Amounts above contributions need two guarantors, and the loan may not exceed the **combined contributions of the borrower and both guarantors**: the coverage math is computed and stored with the terms before approval.
7. After **Approve Loan**, the member gets an email and a portal inbox notice. The member loan account and the **Loans** portfolio stay at zero until the Cooperative sends the funds. If **Auto-Issue Agreement Documents** is enabled and the guarantor/borrower master documents are set on **Forms & Documents**, approval also issues prefilled signature documents: each member signer (borrower and each guarantor) gets an email and portal notice with their personal signing link, and disbursement stays blocked until every document is signed.
8. On the next **Import New Bank Activity**, PFM recognizes the bank outflow that matches the approved amount, records it as **Loan Disbursement**, opens that member's loan account, and adds the loan to the portfolio. The repayment schedule realigns to that bank date: first repayment is due 30 days later, then monthly on that day. The member gets an email and a portal inbox notice naming the disbursement date and first due date. Later **Loan Repayment** rows track against that account the usual way.
9. Download the repayment plan with **Download PDF** or **Download Excel** on the loan application card, the member **Loan Terms to Review** card, the inbox notice, or the open loan on **Loan Account**.
10. **Reject** keeps the record as rejected; **Delete** removes unapproved applications only.

### Membership applications workflow

1. Applicant submits via public **Apply for Membership** link. They immediately receive an email: the Cooperative received the application, they are welcome, and they will get another email with transaction details after deposits are verified.
2. Cooperative admins are notified in three ways:
   - Flashing badge on the **Forms & Documents** tab
   - A flashing banner under the main tabs (click it to open Forms & Documents)
   - An unread **System Notice** in **Messages** (and an email tip when email is configured)
3. Application appears under **Membership Applications** as **Awaiting Acceptance**. A pending profile is created, but the applicant does **not** appear on the active **Members & Accounts** list yet. **Save Profile** only updates biodata. It does not accept the member, does not create a login, and does not clear the (1) badge.
4. Click **Accept Member**. That:
   - Adds them to the active membership list
   - Creates their portal login
   - Emails a welcome message with a one-time set-password link (24 hours) when email is configured
   - Clears the Forms & Documents (1) badge
5. After Accept, import the bank statement (or Record the deposit). PFM attaches the payment to the new member even when the Zelle name is not identical to the ledger name, as long as the first name is unique. The agreed membership fee ($100) is deducted from that first deposit into membership fee income; the contributions account keeps the extra. **Verify Deposits** is still available if you need to record the fee/contribution when no deposit is on the books yet. When the fee has been taken from a deposit, PFM emails the member and posts a portal notice: the agreed membership application fee was deducted from the initial deposit, and the remaining amount was credited to the contributions account as the first deposit.

**Disregard Application** closes a mistaken or duplicate submission (for example a wrong date of birth, then a second form with the correct details). The disregarded application stays on the list as **Disregarded**, drops off the (1) badge, and is not accepted. If that submission was the only pending profile and it has no ledger activity, the unused profile is removed. A later correct application can still be **Accept Member**. Accepting one application also closes other open applications for the same applicant.

**Delete** removes a test or leftover application from the list (only if not yet accepted). Prefer **Disregard Application** when you want a record of the erroneous submission.

Concluded applications (**Deposits Verified**, **Approved**, **Disregarded**, **Duplicate**) collapse into a **Concluded Applications** section under the active list; expand it to view or delete them on demand.

---

## 18. Users Tab — Logins and Passwords

| Task | How |
|------|-----|
| **Create staff or member login** | **Create Account** form (role, email, password; link member for member role). On a wide screen this sits beside **Provision All Member Logins**. |
| **Provision all members at once** | **Generate Member Credentials** → **Download Credentials CSV**. |
| **Reset one member password** | **Member Portal Accounts** → **Reset Password** (or on the member profile: **Reset Portal Password**). |
| **Portal URLs** | Listed under **Sign-In Pages** (/member, /staff, /admin). |

Members sign in with **username** (not always email). Staff and admins use **email**.

### Reset password (one click)

1. Confirm the reset.
2. PFM creates a new temporary password and a one-time set-password link.
3. If email is configured and the member has a real email on file, PFM **emails** them the username, sign-in link, and a **set-password link**: the member opens it, chooses their own password, and signs in. The link works once and expires in 24 hours; plaintext passwords are never emailed.
4. The admin screen still shows the temp password with **Copy Temporary Password** and **Copy Full Login Details** so you can also send it yourself (text/WhatsApp/etc.).

Temporary passwords must be changed on first member sign-in. Former members cannot receive a password reset (register a new membership instead).

---

## 19. Automated Messages Tab

Open **Automated Messages** any time to read and edit the emails members receive automatically (loan repayment terms, loan application approved, loan disbursed, loan payment due, deposit confirmed, loan repayment confirmed, share capital received, annual dues reminder, membership received, deposits verified, welcome login, password reset, meeting notices, published reports, month-end reminder, and new portal message tips). Deposits, loan repayments, and share capital receipts each get their own email and are never combined into one message. Those notices are also posted to the member portal inbox so members and administrators can re-read the same wording later.

**Email Members Automatically** (the switch at the top of the tab) controls whether any of these emails actually leave PFM. It is **off by default**: no automated email is sent to members until an administrator turns it on. Password resets requested for a member still send, and notices still post to the member portal inbox either way. Emails to administrators (Cooperative registration welcome, admin notices) are not affected.

| Action | What it does |
|--------|--------------|
| **Email Members Automatically** | Master switch for all automated member email. Off means no member receives automated email; portal inbox notices still post. |
| **Open a message** | Shows the current subject, body, placeholders, and a sample preview. |
| **Save Message** | Stores your wording for this Cooperative. The next send uses it. |
| **Restore Default** | Returns that message to the original PFM wording. |

Placeholders such as `{{memberName}}`, `{{paymentAmount}}`, and `{{dueDate}}` are filled in when the email is sent. Do not remove a placeholder if you still want that value in the message.

---

## 20. Subscription Tab

Manage your Cooperative's **Peer Finance Manager** platform subscription. Admin only. Pricing and payment method follow your Cooperative's country, set at registration.

**United States** (up to 25 members):

| Plan | Price |
|------|-------|
| Monthly | $29.99 |
| Quarterly | $89.07 (1% off) |
| Annual | $345.48 (4% off) |

Pay by card (Stripe) or request check payment to Work Chop Inc. Larger Cooperatives: contact Work Chop for enterprise pricing.

**Nigeria** (up to 25 members):

| Plan | Price |
|------|-------|
| Monthly | ₦40,343 |
| Quarterly | ₦119,818 (1% off) |
| Annual | ₦464,744 (4% off) |

Pay by direct bank transfer: pick a plan to see the transfer details, send the amount, then click **Notify Transfer Sent**. The platform team confirms receipt and activates your subscription.

---

## 21. Common Monthly Workflows

### Treasurer month-end checklist

1. **Import New Bank Activity** — cumulative statement through today.
2. Fix any **Review** rows in preview; confirm balance check is green.
3. Click **Add New Transactions**. Members with new deposits or loan repayments are emailed automatically.
4. Open **Cooperative Books** → confirm **Ledger Checking Balance** matches your bank.
5. Spot-check a few members on **Members & Accounts**.
6. Members can now download their own monthly statement PDFs in **My Account** (no admin action needed).
7. **Generate** and **Publish** Monthly Status Report (optional: auto-publish is on by default).
8. Announce next **Meeting** if needed.

### Approve a new member

1. Open **Forms & Documents**.
2. Click **Accept Member** on the correct application (do not wait for the bank import). If an earlier form was wrong, click **Disregard Application** on that row first.
3. Import the bank statement (or Record the deposit). The agreed membership fee is deducted automatically; the contributions account keeps the extra. Click **Verify Deposits** only if no deposit is on the books yet.

### Disburse a loan

1. **Record** → **New Loan** (borrower, guarantors, terms).
2. Record disbursement via bank import or manual entry.
3. **Loans** tab → create agreements if needed.

---

## 22. Fix a Misclassified Bank Entry

On **Members & Accounts**, open the member → expand **Contributions Account** or **Loan Account**.

Every adjustable bank row has a **Category** dropdown and a **Split** button. There is **no Save Changes button on the table**.

**Contributions Account:** Member Deposit, Withdrawal, Distribution, Registration Fee, Other Cooperative Income, and cross-classifications (e.g. deposit → Loan Repayment).

**Other Cooperative Income** covers credits that belong to the Cooperative but not to any member: payment surpluses, refunds, and misc bank credits. Rows typed Other Cooperative Income count as income on the Total Cooperative Income and Cooperative Net Income cards (with their own drill-down) and on the monthly report income statement, and they do not change any member balance. Member is optional on the line; leave it blank for non-member income.

**Registration Fee / Membership Fee classifications** (including inside a Split) record the member-side credit and the fee leg together, so the member's Contributions balance nets to zero while the fee counts as income: matching the deposit + Membership Fee rows the import template uses for dues receipts.

**Loan Account:** Use **Bank Ledger Rows (Split or Reclassify)** for full bank amounts, or the per-loan repayment table (same **Split** / **Category** controls). Works the same for every Cooperative and every member.

### Reclassify (move whole entry to another category)

1. Change the **Category** dropdown (e.g. Member Deposit → **Loan Repayment**).
2. Click **OK** on the confirm dialog (or **Cancel** to undo).
3. Balances update immediately. The row moves to the correct account section.

### Split (part contribution, part loan, expense, or any mix)

1. Click **Split** on the row.
2. In the **Split Transaction** dialog, set **Category**, **Member** (when required), and **Amount** on each line.
3. Use **Add Line** for a third, fourth, or more parts. Mix contributions, loans, expenses, CD, and investment categories as needed.
4. Line amounts must total the original bank amount exactly. **Save Split** stays disabled until they do.
5. Click **Save Split**.
6. Download the updated **Xlsx** / **Csv** ledger from the prompt and replace your local master so PC and cloud stay aligned.

After a split, **Current Bank Balance** is unchanged when the math is correct. **Bank Reconcile Status** realigns when only the internal row count rose (any number of split lines) and the verified cash balance still matches.

### After reclassify or split

A green **Ledger Updated** banner offers **Download Xlsx Ledger** / **Download Csv Ledger**, plus a notice to replace your local master. Adjustments are saved per tenant and re-applied on every **Full Ledger Refresh**.

**Not adjustable here:** rows showing **:** in Category (Cooperative-level ledger types, not member bank rows).

---

## 23. When Numbers Look Wrong

| Situation | What to do |
|-----------|------------|
| **Bank balance wrong after import** | Check preview **Review** rows. Re-upload cumulative stmt; Skipped rows are fine. |
| **Import blocked (ledger below expected balance)** | Ledger is missing history. The expected balance is the statement opening plus activity already in the ledger, so a debit mid-period (check, loan disbursement) no longer causes this. **Full Ledger Refresh** with master file, then import stmt again. |
| **Import blocked (ending mismatch)** | Fix **Type**/**Member** on **New** rows in preview, or fix base ledger first. |
| **One member's row wrong** | [Reclassify or split](#22-fix-a-misclassified-bank-entry) on **Contributions Account** or **Loan Account** (Bank Ledger Rows). |
| **Payment covers loan and contribution** | **Split** on the full bank row: set lines and **Save Split** (Coop Admin). |
| **Whole ledger corrupted** | **Full Ledger Refresh** (master) + **Import New Bank Activity** (current month stmt). |
| **Bank Reconcile Status: Out of Sync** | Cash balance at the verified date drifted, or an older build flagged a split’s extra ledger row. Prefer **Full Ledger Refresh** + cumulative stmt import if the **balance** is wrong. If only the row count changed after a Split and the bank balance is still correct, deploy the classification row-align fix (or Refresh Cooperative Books after that deploy). |

---

## 24. Common Problems

| Problem | What to try |
|---------|-------------|
| Invalid username or password | Check organization code, username/email, and password (case-sensitive). Sign-in uses the same message if the organization code is wrong, so a guess does not confirm that a Cooperative exists. |
| Blank page or login spins | Wait 30 seconds; hard-refresh (**Ctrl+Shift+R**). |
| PDF download fails | Wait one minute after a deploy; try again. |
| Birthday or date off by one day | Ensure latest app version is deployed. |
| Applicant not on Members list | They stay **Pending Approval** until you click **Accept Member** on **Forms & Documents**. Saving the profile is not enough. |
| Wrong or duplicate membership application | **Forms & Documents** → **Disregard Application**. Accept the later correct submission. |
| Dropdown change did nothing | You may have clicked **Cancel** on the reclassify confirm dialog. |

---

## 25. Maintenance Tab (Backup, Restore, Profile Tools)

**Admin → Maintenance** is where Cooperative admins back up, restore, and normalize profiles on the live site.

| Section | Purpose |
|---------|---------|
| **Database Backup** | Download a copy of `peerfinance.db` for this Cooperative (archive or before risky changes). **Download Encrypted Backup** (recommended) asks for a passphrase (8+ characters) and produces a `.db.enc` file that stays protected on disk; **Download Unencrypted** produces a plain `.db`. On a wide screen this sits beside **Database Restore**. |
| **Database Restore** | **Choose File** to select a `.db` or `.db.enc` backup (enter the passphrase for an encrypted file), preview row counts, then restore. Replaces live data; no Manual Deploy required. |
| **Normalize Profiles (Title Case)** | Preview and apply formatting to member profiles and ledger names on production. |
| **Loan Reference Workbook** | Upload `loan details and interest.xlsx` when this Cooperative's loan collection targets come from a reference workbook. Saved per Cooperative. |

**When to use restore:** disaster recovery or copying a known-good backup onto production. For bank ledger corrections, prefer **Import → Full Ledger Refresh** + **Import New Bank Activity** so reconcile anchor stays correct.

---

## 26. Offline App on Your PC

**PeerFinanceManager.exe** in the AssurCoop folder works without internet for desk work.

It does **not** auto-sync with the live website. See [UPDATE-AND-PUBLISH.md](./UPDATE-AND-PUBLISH.md) for publishing changes.

---

## 27. Getting Help

| Need | Contact |
|------|---------|
| **Technical / admin issues** | Your Cooperative administrator (e.g. Yinka Daramola: `yinka@eworkchop.com` for Assurance). |
| **Deploy and publish app changes** | [UPDATE-AND-PUBLISH.md](./UPDATE-AND-PUBLISH.md) |
| **Database backup or restore** | **Admin → Maintenance** (see §25) |
| **Email notifications setup** | [EMAIL-NOTIFICATIONS-SETUP.md](./EMAIL-NOTIFICATIONS-SETUP.md) or [BLUEHOST-EMAIL-RELAY-SETUP.md](./BLUEHOST-EMAIL-RELAY-SETUP.md) |

---

*Last updated: October 21, 2026. This guide covers all admin tabs and member workflows for every Cooperative tenant on Peer Finance Manager.*
