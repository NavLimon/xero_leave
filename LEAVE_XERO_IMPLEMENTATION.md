# Staff Leave And Xero Payroll AU Integration

This project now contains a test workflow for staff creation, user switching, leave requests, manager approval, and syncing approved leave to Xero Payroll AU.

## What Was Added

- Local staff profiles are stored in `data.json`.
- Creating a staff profile also attempts to create a Xero Payroll AU employee with personal, tax, payroll, and bank details.
- Staff creation now captures first name, last name, DOB, gender, address, mobile, email, emergency contact, employment basis, pay frequency, employee group, holiday group, ordinary earnings rate, TFN, Australian residency/tax scale defaults, and bank account.
- Pay frequency, payroll calendar, ordinary earnings rate, and employee group options are loaded dynamically from the connected Xero organisation where the API exposes them.
- Existing active Xero Payroll AU employees can be searched and linked into the local staff list.
- Staff can be deleted locally. If they are connected to Xero, the app attempts to terminate the Xero employee first.
- The staff table shows whether that staff member is connected to Xero and the Xero employee ID when available.
- The app creates a test user for each staff profile, so you can switch between the built-in manager and staff users.
- Staff can submit annual leave and sick leave requests.
- Leave requests can include the number of hours to send to Xero.
- Managers can approve or reject pending leave.
- Approved leave is sent to Xero as a Payroll AU leave application and then approved in Xero.
- If an approved leave request is edited, the app updates the matching Xero leave application.
- Xero leave application descriptions include a `DC portal:` audit line showing that the leave was created or updated through this portal.
- Failed approved leave syncs can be retried after correcting employee payroll setup.
- Before sending leave, the app now checks that the Xero employee pay template contains their ordinary earnings rate and that the requested leave type is assigned to the employee. Missing pay-template earnings lines or leave lines are added automatically where Xero accepts the update.
- Xero sync failures are stored on the local staff or leave record so testing can continue even when the Xero sandbox/payroll setup is incomplete.

## Important Xero Limitations

This implementation targets Xero Payroll AU through the `xero-node` SDK. The installed SDK exposes Payroll AU methods for employees and leave applications, including `createEmployee`, `createLeaveApplication`, `approveLeaveApplication`, and `updateLeaveApplication`.

Xero Payroll is region-specific. This code uses `xero.payrollAUApi`, so it is for Australian payroll organisations. UK and NZ payroll have different API shapes and leave models.

The installed `xero-node` Payroll AU SDK exposes employee create, get, list, and update methods, but no `deleteEmployee` method. The delete button in this prototype therefore removes the staff member locally and, when connected to Xero, uses employee update to set a termination date, termination reason, and `TERMINATED` status. Treat this as ending employment in Xero, not a guaranteed hard delete from Xero's records.

The installed `xero-node` Payroll AU employee model does not expose an employee `notes` or employee history-notes field. Because of that, this prototype does not write free-text audit notes directly onto the Xero employee profile. For leave changes, the app writes a clear `DC portal:` audit line into the Xero leave application `description`, which is the supported free-text field on Payroll AU leave applications. For employee create/link/termination results, the app keeps the audit message locally in `xeroSyncMessage`.

Custom Connections are tied to one Xero organisation and do not use browser login, callbacks, refresh tokens, or tenant selection.

Creating a real payable employee in Xero usually requires more than first name, last name, email, date of birth, and start date. Xero Payroll AU requires a home address for employee creation. Leave creation also requires payroll setup on the employee. This prototype now automatically assigns the first weekly payroll calendar it finds in Xero, sets `employmentType = EMPLOYEE`, sets `incomeType = SALARYANDWAGES`, writes `taxDeclaration.employmentBasis` from the selected local value, adds the ordinary earnings rate into the employee pay template when missing, and assigns the requested leave type into the employee pay template when missing. Tax declaration details, bank account, superannuation, and other payroll setup may still be required before the employee is fully payable.

For staff creation, this prototype sends these Payroll AU employee fields to Xero when supplied:

- `firstName`, `lastName`, `dateOfBirth`, `gender`, `mobile`, `email`, `homeAddress`, `startDate`, `jobTitle`
- `employmentType = EMPLOYEE`
- `incomeType = SALARYANDWAGES`
- `payrollCalendarID`, resolved from the selected Xero payroll calendar or from the selected pay frequency
- `employeeGroupName`, matched by name from Xero tracking options when available
- `ordinaryEarningsRateID` plus a starting pay-template earnings line
- `taxDeclaration.employmentBasis`
- `taxDeclaration.taxFileNumber`
- `taxDeclaration.australianResidentForTaxPurposes = true`
- `taxDeclaration.residencyStatus = AUSTRALIANRESIDENT`
- `taxDeclaration.taxScaleType = REGULAR`
- `bankAccounts[]` with account name, BSB, account number, and remainder account flag

Emergency contact and holiday group are stored locally in this prototype. The installed Payroll AU employee model does not expose supported fields for emergency contact or holiday group, so sending them directly to Xero would rely on unsupported fields and may be rejected. Holiday group is defaulted locally to `Victoria`.

Leave sync requires Xero leave type IDs, but users do not need to enter them manually. At approval/update time the server fetches Xero Payroll AU leave types and resolves:

- Annual leave by `leaveCategoryCode = ANNUALLEAVE`, then name fallback containing `annual`.
- Sick leave by `leaveCategoryCode = PERSONALSICKCARERSLEAVE`, then name fallback containing `sick` or `personal`.

The **Load Leave Types** button remains available as a diagnostic check so you can see what Xero returned.

Rejected leave is not sent to Xero. If a leave request was already approved and synced, this prototype does not implement deleting or reversing that leave in Xero.

## Required Xero Scopes

Add these scopes to the Xero Custom Connection app:

```text
accounting.settings
accounting.contacts
accounting.invoices
payroll.employees
payroll.leaveapplications
payroll.payitems
payroll.settings
```

After changing scopes in the Xero Developer Portal, re-authorise the Custom Connection for the organisation.

## Files Added Or Changed

- `src/appStore.js`: JSON-backed local store for users, staff, and leave requests.
- `src/xeroPayroll.js`: Xero Payroll AU helper functions.
- `src/xeroClient.js`: adds Payroll AU scopes.
- `src/server.js`: adds staff, users, leave, manager decision, existing Xero employee linking, staff deletion/termination, and leave type lookup API routes.
- `public/index.html`: replaces the CSV-only UI with the staff leave console.
- `public/app.js`: frontend state and API calls for the leave workflow.
- `public/styles.css`: layout and table styling for the new console.

The old invoice CSV API routes are still present in `src/server.js`, but the browser UI is now focused on staff leave.

## How To Run

1. Install dependencies:

   ```bash
   npm install
   ```

2. Configure `.env`:

   ```env
   PORT=3000
   XERO_CLIENT_ID=your_custom_connection_client_id
   XERO_CLIENT_SECRET=your_custom_connection_client_secret
   ```

3. Start the app:

   ```bash
   npm run dev
   ```

4. Open:

   ```text
   http://localhost:3000
   ```

## Test Workflow

1. Confirm the top-right status says **Xero connected**.
2. Optionally click **Load Leave Types** to confirm Xero exposes annual and sick/personal leave types.
3. Create a staff profile with first name, last name, email, date of birth, start date, employment basis, and home address.
4. Check the staff table:
   - **Connected** means Xero returned an employee ID.
   - **Not connected** means local creation worked, but Xero employee creation failed. Read the sync message for the reason.
5. Switch the active user to the new staff member.
6. Submit annual leave or sick leave.
7. Switch back to **Test Manager**.
8. Approve the leave request.
9. Check the leave table sync status:
   - `synced`: created and approved in Xero.
   - `failed`: local approval was saved, but the Xero call failed.
   - `not_synced`: pending or rejected locally.
10. Open the matching leave application in Xero and check its description/details field for the `DC portal:` audit line. This does not appear in the employee profile History & Notes section because Xero Payroll AU does not expose custom employee notes through this API.
11. Edit an approved leave request and save. The app will call Xero update for the existing leave application and refresh the `DC portal:` audit line in the Xero leave description.
12. If an approved leave request failed to sync, fix the issue and click **Retry Sync**.

## Link Existing Xero Worker

1. Use **Connect Existing Xero Worker** to search by name, email, job title, or employee ID.
2. Pick the local role to use in this test app.
3. Click **Connect** beside the Xero employee.
4. The app creates a local staff profile and test user linked to the Xero `employeeID`.

## Delete Staff

1. Click **Delete** on the staff row.
2. If the staff member is not connected to Xero, the app removes the local staff, their test user, and their local leave requests.
3. If the staff member is connected to Xero, the app first attempts to terminate the employee in Xero Payroll AU, then removes the local staff, test user, and local leave requests.
4. If Xero rejects termination, the local staff record is kept so the systems do not drift silently.

## API Routes

```text
GET  /api/bootstrap
GET  /api/users
GET  /api/staff
POST /api/staff
DELETE /api/staff/:staffId
GET  /api/xero/employees
GET  /api/xero/employee-options
POST /api/staff/link-xero
GET  /api/leave
POST /api/leave
PATCH /api/leave/:leaveId
POST /api/leave/:leaveId/decision
POST /api/leave/:leaveId/sync
GET  /api/xero/leave-types
```

Existing invoice routes remain:

```text
POST /invoices
POST /api/csv/preview
POST /api/csv/send
```

## Replicating In Another System

1. Model staff separately from Xero employees. Store the local staff ID and the returned `xeroEmployeeId`.
2. Resolve leave type IDs dynamically from Xero pay items by stable metadata such as `leaveCategoryCode`; use name matching only as a fallback.
3. Cache resolved leave type IDs per organisation if needed, but refresh when Xero returns a missing/inactive type error.
4. Resolve the organisation's weekly payroll calendar from Xero Payroll AU calendars and store its `payrollCalendarID`.
5. For staff creation, dynamically fetch tenant-specific setup data:
   - Payroll calendars from Payroll AU calendars, selecting the calendar that matches the chosen pay frequency.
   - Ordinary earnings rates from Payroll AU pay items.
   - Employee group options from the Xero tracking category configured as Payroll AU employee groups.
6. Create the staff record locally first, then attempt Xero employee creation with `payrollCalendarID`, `employmentType = EMPLOYEE`, `incomeType = SALARYANDWAGES`, `taxDeclaration.employmentBasis`, `taxDeclaration.residencyStatus = AUSTRALIANRESIDENT`, `taxDeclaration.taxScaleType = REGULAR`, `ordinaryEarningsRateID`, `employeeGroupName`, and bank account details.
7. Store fields that the Payroll AU employee API does not expose, such as emergency contact and holiday group, in your local system unless your target Xero API version exposes supported fields.
8. Before creating leave, verify the Xero employee still has a payroll calendar, employment basis, ordinary earnings rate, a pay-template earnings line for that ordinary earnings rate, and the requested leave type assigned in their pay template; repair the setup if needed.
9. Keep sync status fields on the local record:
   - `xeroConnected`
   - `xeroSyncStatus`
   - `xeroSyncMessage`
10. Store leave requests locally with a lifecycle such as `pending`, `approved`, and `rejected`.
11. Only send leave to Xero after manager approval.
12. Store leave hours locally and map them to Xero Payroll AU `leavePeriods[].numberOfUnits`.
13. Calculate Xero `leavePeriods[].payPeriodStartDate` and `payPeriodEndDate` from the employee payroll calendar. These are payroll period dates, not the leave start/end dates.
14. Store the resolved `xeroLeaveTypeId` on the leave request for traceability.
15. Store the returned `xeroLeaveApplicationId`.
16. On later changes, update Xero using the stored Xero leave application ID and re-resolve the leave type if the category changed.
17. Write audit text into supported Xero fields. For Payroll AU leave applications, use `description` to include a line such as `DC portal: annual leave updated...`. Do not assume Payroll AU employee profile notes are available unless your target SDK/API version exposes a supported field or endpoint.
18. Treat Xero sync as fallible. Do not lose the local approval/change if Xero rejects the request; show the failure and allow retry or correction.
19. For production, add authentication, role enforcement, audit logs, retry queues, server-side date overlap checks, and a proper database.

## References

- Xero Payroll AU Leave Applications: https://developer.xero.com/documentation/api/payrollau/leaveapplications
- Xero Custom Connections: https://developer.xero.com/documentation/guides/oauth2/custom-connections/
