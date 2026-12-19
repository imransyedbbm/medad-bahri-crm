# Medad Bahri Business Tracker: setup

Everything is done in the browser. Allow about an hour.

## 1. Supabase (database and logins)
1. Create a new project and choose the region (Mumbai is the nearest to you on the list).
2. Open SQL Editor, paste all of `database/1-schema.sql` and click Run. Run it once only.
   Then do the same with `database/4-upgrade-reports.sql`, `database/5-upgrade-items.sql` and `database/6-fix-due-dates.sql`, `database/7-supplier-po.sql` and `database/8-supplier-po-stage.sql`, in that order.
3. Open the Authentication sign-in settings and turn OFF new user sign-ups.
4. Set the minimum password length to 10. Then go to Authentication > Users > Add user, create the four logins and tick Auto Confirm User.
   Use a different password for each. Each person should click Change password the first time they sign in.
5. In `database/2-team.sql`, replace the four example emails. Paste it into SQL Editor and click Run. Every row should say Ready.

## 2. GitHub (code)
1. Create a new PRIVATE repository.
2. Unzip the file. Choose Add file > Upload files and drag in everything inside the folder.
3. Open `public/config.js`, click the pencil, and enter your project URL and PUBLISHABLE key. Commit.
   Never use the secret or service_role key. Never upload job data or CSV files here.

## 3. Vercel (website)
1. Choose Add New > Project and import the repository.
2. Leave the settings as they are and click Deploy.

## 4. Check privacy BEFORE entering real jobs
1. Sign in as SP01 and add a job called TEST SP01. Sign out.
2. Sign in as SP03. TEST SP01 must not appear. Add TEST SP03. Sign out.
3. Sign in as SP01 again. TEST SP03 must not appear.
4. Sign in as Management. Both must appear. Delete both.
If any check fails, stop and don't enter real data.

## 5. Bring in the existing jobs
Sign in as Management and use Import CSV with the old tracker's export. Read the message before you confirm:
it warns about jobs already in the tracker and stages that will differ. Dates like 03/04/2026 are read as day first (3 April).

## Every week
Management: Export CSV with all filters cleared. The free Supabase plan has no backups.
The CSV holds the jobs, not the change history.

## When people change
- Someone leaves: run `database/3-block-a-person.sql` with their email.
- Someone is replaced: create the new login, change the email in `2-team.sql` and run it with the full list. Then update the name, for example:
  `update public.sales_codes set name = 'New Name' where code = 'SP03';`
- Forgotten password: delete that login under Authentication > Users, add it again with the same email and a new password,
  then run `2-team.sql` with the full list. Their jobs are not affected.
