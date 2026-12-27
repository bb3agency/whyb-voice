# Everyday: what to press for the ordinary things

For the person who runs the console alone, mostly from a phone. Everything here is done on
`admin.whybvoice.com`; "the client's page" is **Clients**, then the client's name. When an alarm
email sent you, follow the runbook it links instead.

## A client asks, or something is wrong with one client

| What happened | What to press | Know before you press |
|---|---|---|
| Papers came in | **To review**, **Identity**. Open each file, then **Approve** or **Reject** | The owner's ID file is deleted either way. The reason you type is emailed to them word for word |
| We refused the papers | Nothing. They send them again and the count on **To review** comes back | The client's page says "Rejected" until then |
| They cannot sign in | Ask them to use **Forgot your password?** on the sign-in page. The client's page, **Account**, **Team** shows which address they joined with | The link works once, for an hour. We never see or set a password |
| No email reaches them | Client's page, **Account**, **Team**: is the address right? | `email-bounces.md` says which addresses we stopped writing to, and how to start again |
| They lost the mailbox | Client's page, **Account**, **Team**, **Invite someone** with the new address, make that person an owner, then **Remove access** for the old one | Be sure it is really them: call the number on their papers. Whoever you invite sees every call |
| Their agent says something wrong | Client's page, **Agents and numbers**, the agent, **What it is told** (a fact) or **Script**. Change it, then **Apply to live calls** | Calls already running keep the old words |
| It must stop talking now | **View as client**, **Agents**, the agent, **Switch it off** | Its phone numbers come off it, and nobody answers them until it is on again with its number put back |
| Stop one client's outgoing calls | Client's page, **Account**, **Account state**, **Suspend** | Incoming calls are still answered. They are emailed your reason. **Reactivate** on the same row undoes it |
| Somebody they called is angry | `dnc-complaint.md`, section 0 | |
| The phone company passed on a complaint | **To review**, **Complaints**, **Answer** | Seven days, or their calls stop |
| They want to leave | Client's page, **Account**, **Close the account** | They are emailed. Undo until the erasure date shown there. Credit left is lost, so refund first if you mean to |

## Money

| What happened | What to press | Know before you press |
|---|---|---|
| A bank transfer arrived | Client's page, **Money**, **Record a payment** | Check it on the bank statement first. They are emailed |
| You recorded too much, or the wrong client | **Money**, **Fix or adjust**, **Correct a wrong entry** | They are not emailed. No undo, but another entry puts it back |
| You recorded too little | **Fix or adjust**, **A payment was for more than we recorded** | |
| You want to say sorry | **Fix or adjust**, **Give this client credit** | They are emailed that it is a gift, and so is every super admin |
| Money back to them | **Fix or adjust**, **Refund a payment** | Only a payment made on the site. It leaves at once, for good. A bank transfer goes back by bank transfer: `topup-payments.md` B9 |
| Their bank disputes a payment | Top menu **Money**, **Payments**: **Contest** or **Accept and refund**, before the day shown | `topup-payments.md` B5. Nobody mails you how it ended: look under **Older disputes** |
| A price for one client | **Money**, **Price a minute**, **Set a special price** | From now on, for new credit only. They are not emailed |
| A price for everybody | **Settings**, **Configuration**, **Prices and costs**, **Record a new card** | Thirty days ahead, and the email to every client goes at once. **Withdraw** calls it off and emails again |

## All clients at once

| What happened | What to press | Know before you press |
|---|---|---|
| Calls go out that should not | **Operations**, **Halt all outgoing calls** | Incoming calls are still answered. The same place starts them again |
| Something is broken for everybody | **Operations**, **Auto-healer**, **Public status page**, **Post a notice** | The public reads it. Take it off there when it is over |
| You will be working on the server | **Settings**, **Maintenance**, **Schedule a window** | `maintenance-window.md` |
| Money at a supplier runs out | **Money**, **Balances** | `service-balances.md` |
| A release went wrong | `deploy-failed.md`, section 0: from your phone | |

## You and other admins

| What happened | What to press | Know before you press |
|---|---|---|
| Somebody is to help you | **Settings**, **Admins**, **Add admin**, role **Admin** | They see every client's calls and contacts. They cannot see keys, stop calls for everybody, change the price list or give credit |
| They leave | The same page, **More actions**, **Remove access** | They are signed out at once |
| You have a new phone | Open `admin.whybvoice.com` and sign in: password, then the code we email you | |
| You lost the old phone | Sign in on another device and change your password: that signs the old phone out | |
| You cannot reach your mailbox | Another super admin gives a new address: **Add admin**, role **Super admin**. If you are the only one, it needs the server: `first-deploy.md`, section 7 | So keep two super admins, or two people who can open that mailbox |
| Who did what | **Operations**, **What admins did**; for one client, its **Account**, **Activity** | "Not known who" beside a failed sign-in: somebody typed that admin's address with a wrong password |
