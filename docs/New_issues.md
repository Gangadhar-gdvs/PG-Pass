> **Status (4 Dec 2026): all items below are resolved or answered.** This file is the
> user's raw report and is kept as written. Details: `docs/AUDIT-2026-12-01.md` →
> "User-reported issues — status".
>
> | Report | Status |
> |---|---|
> | Owner photo / PG photo upload fails | Code fixed (clear "blocked by storage" message). Remaining step is ops: apply `docs/B2-CORS-SETUP.md` to the bucket. |
> | Resident search doesn't show PGs | Fixed (case-tolerant city search + error state). A PG shows only when its owner turns on **Settings → Public Listing** and the admin hasn't turned off Discovery for it. |
> | Admin URL opens landing / admin button opens owner login | Fixed (admin-host matching incl. Vercel URLs; `/admin` on the main host redirects to the admin host; no admin button on the landing). |
> | Landing: bottom tabs, resident section | Done (no bottom tabs; owner + resident sections). |
> | Scrollbars on every page | Done (hidden app-wide; scrolling still works). |
> | Website or mobile app? | Keep the installable PWA; a Play Store wrapper (TWA) later if needed. |

---

Owner Panel :

When i try to add profile or add PG photo's i get not reach PG pass, check internet connection error 



Resident login:
In search the existing PGS not showing, when it shows, is there any option of PGS owner panel or admin panel or any other things required for showing like any permissions etc., 


Admin panel :

When i open the admin deployed url it will open the landing page instead of admin login , and from landing page when i click on admin it opens the staff or owners login page not the admin , and also don't need to mention admin button in the landing page because its a seperate url directly open admin login page , 


Landing page:
No bottom tabs in the page tabs not needed , and also i think we can add two tabs or sections format for clearly understand of residents and pg owner about our pg pas current landing page good for understanding owner of pg, but residents related not there ,


Whole app and all pages it shows scrollbar , we don't need to show the scroll bar in any pages, user can scroll without scrollbar also , showing scrollbar is worst 



Main doubt?

Can i continue this website or make it app for mobiles is best? Because our main goal is mobile for owners and residents, which is best for owners and residents without issues or any other unwanted irritations or over struggle or difficult to manage of the owners and residents 
