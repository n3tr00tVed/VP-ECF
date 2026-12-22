# Project Requirement Document: Web Application UI and Workflow Improvements

## Introduction
This document defines the priority improvements needed to make the account, sign-in, and dashboard experience clearer, more reliable, and more professional. The goal is to reduce confusion during onboarding, ensure account actions behave as users expect, and present a consistent interface after sign-in. Each item below describes the current issue, the required change, and the expected outcome so product, design, and development can work from the same plan.

## 1. Registration Flow Reliability
- **Current issue:** New users can encounter errors during account creation when required account data is not saved correctly, which blocks onboarding.
- **Required change:** Review and fix the registration process end to end (form submission, validation, account creation, and confirmation). Ensure every required account field (including name, email, mobile number, and password) is saved consistently and the user receives a clear success or error message.
- **Outcome:** A new user can create an account without errors and knows immediately whether registration succeeded.

## 2. Profile Avatar Update (Welcome & Account)
- **Current issue:** Users cannot personalize their profile image after account creation.
- **Required change:** Add a “Change avatar” option in the account/profile area and show the avatar on the welcome/dashboard experience. When a user uploads a new image, validate the file (type/size), save it to that user’s account, and display the updated avatar right away. The avatar must be stored per user (not shared).
- **Visual reference (mockup note):** Profile header = [circular avatar] + [“Change avatar” button] + user name; on upload, the circle previews the new image before saving.
- **Outcome:** Each user sees their own profile picture across their signed-in experience.

## 3. Dashboard Sign-In / Sign-Out Actions (Authentication-Aware)
- **Current issue:** The dashboard does not consistently show the right account action for the user’s current state.
- **Required change:** Show one clear account action based on authentication status:
  - **Not signed in / new / locked out:** show a **“Sign In”** button that redirects to the login page.
  - **Signed in:** show a **“Sign Out”** button. After sign-out, redirect the user to the welcome/landing page.
- **Outcome:** Users always see the correct next action and are never left on a protected page after signing out.

## 4. Two-Factor Authentication (2FA) Prompt Behavior
- **Current issue:** The 2FA step can feel confusing when users are unsure when it is required.
- **Required change:** Confirm the intended 2FA rule with stakeholders, then implement it consistently:
  - If 2FA is **required/enabled** for the account, prompt for the authenticator code during sign-in.
  - If 2FA is **not enabled**, do not block sign-in with an authenticator prompt; instead show a clear “Set up authenticator (recommended)” button in account/security settings for future use.
- **Note (actionable):** The current product requires 2FA for account protection; any change to make it optional must be an explicit, approved security decision before development.
- **Outcome:** Users are prompted for 2FA only when the agreed rule requires it, with a clear path to enable it later.

## 5. Dashboard Visual Refresh (Professional)
- **Current issue:** The dashboard needs a more polished, professional appearance.
- **Required change:** Redesign the dashboard with a clean layout, consistent spacing, readable typography, and a restrained color palette aligned with the institution brand. Prioritize clear sections (summary, quick actions, recent activity) and remove decorative or generic “template-like” visuals. Provide a simple desktop/mobile mockup for approval before build.
- **Visual reference (mockup note):** Top = welcome + account action; middle = key summary cards; lower = quick actions and recent activity table; ample white space, no clutter.
- **Outcome:** A trustworthy, easy-to-scan dashboard that feels purpose-built for administrators.

## 6. Remove “Set Up an Institution” from the Landing Page
- **Current issue:** The landing page shows a “Set Up an Institution” option, which adds confusion to the entry path.
- **Required change:** Remove the “Set Up an Institution” option from the landing/welcome page. Keep the primary path simple (e.g., “Sign In” / “Create account” as appropriate). Ensure institution setup, where needed, happens only inside the appropriate authenticated or guided registration flow.
- **Outcome:** A simpler landing page with one clear starting point.

## Conclusion
Delivering these six changes will make onboarding reliable, keep account actions predictable, and give the workspace a clean, professional feel. Success will be measured by: error-free registrations, correct sign-in/sign-out behavior, avatar updates saved per user, a 2FA flow that matches the approved rule, and a landing/dashboard experience that shows only the right information at the right time.
