"use strict";

function fail(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  return error;
}

async function hasPermission(client, permission) {
  const { data, error } = await client.rpc("has_samcos_permission", {
    requested_permission: permission
  });

  if (error) {
    throw fail(503, "PERMISSION_CHECK_UNAVAILABLE",
      "Permission verification is temporarily unavailable.");
  }

  return data === true;
}

function requireClient(req) {
  if (!req.user?.id || !req.supabaseUser ||
      typeof req.supabaseUser.rpc !== "function") {
    throw fail(401, "AUTHENTICATION_REQUIRED", "Authentication required.");
  }

  return req.supabaseUser;
}

function createMembershipQueueHandler() {
  return async function membershipQueue(req, res, next) {
    try {
      const client = requireClient(req);

      if (!(await hasPermission(client, "members.review"))) {
        throw fail(403, "MEMBERSHIP_REVIEW_DENIED",
          "You are not authorized to review membership applications.");
      }

      const { data, error } = await client
        .from("membership_applications")
        .select([
          "id",
          "application_reference",
          "user_id",
          "full_name",
          "phone",
          "email",
          "residential_address",
          "date_of_birth",
          "occupation",
          "gender",
          "next_of_kin",
          "identification_type",
          "phone_verified_at",
          "phone_verified_by",
          "membership_declaration_accepted_at",
          "status",
          "reviewed_by",
          "reviewed_at",
          "review_notes",
          "created_at"
        ].join(","))
        .order("created_at", { ascending: true })
        .limit(100);

      if (error) {
        throw fail(503, "MEMBERSHIP_QUEUE_UNAVAILABLE",
          "Membership applications are temporarily unavailable.");
      }

      res.set("Cache-Control", "no-store").json({
        applications: Array.isArray(data) ? data : []
      });
    } catch (error) {
      next(error);
    }
  };
}

const { createResendEmailAdapter } = require("./providers/resend");
const { createTermiiSmsAdapter } = require("./providers/termii");

function createMembershipDecisionHandler({
  pool,
  sendEmail = createResendEmailAdapter(),
  sendSms = createTermiiSmsAdapter()
}) {
  if (!pool || typeof pool.connect !== "function") {
    throw new Error("A PostgreSQL connection pool is required.");
  }

  return async function decideMembership(req, res, next) {
    let db;
    let transactionStarted = false;

    try {
      const client = requireClient(req);
      const actorId = req.user.id;

      if (!(await hasPermission(client, "members.review"))) {
        throw fail(403, "MEMBERSHIP_REVIEW_DENIED",
          "You are not authorized to review membership applications.");
      }

      const applicationId = String(req.params.id || "");
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(applicationId)) {
        throw fail(400, "INVALID_APPLICATION_ID",
          "The membership application ID is invalid.");
      }

      const decision = String(req.body?.decision || "").toLowerCase();
      const note = typeof req.body?.note === "string"
        ? req.body.note.trim().slice(0, 1000)
        : "";

      const allowed = [
        "under_review",
        "information_requested",
        "approved",
        "rejected",
        "phone_verified"
      ];

      if (!allowed.includes(decision)) {
        throw fail(400, "INVALID_MEMBERSHIP_DECISION",
          "Choose a valid membership decision.");
      }

      if (["information_requested", "rejected"].includes(decision) && !note) {
        throw fail(400, "DECISION_REASON_REQUIRED",
          "A reason is required for this decision.");
      }

      db = await pool.connect();
      await db.query("BEGIN");
      transactionStarted = true;

      // Management handles routine decisions; Super Administrator retains
      // emergency/oversight authority. Phone verification is Super Admin only.
      const managementResult = await db.query(`
        SELECT
          EXISTS (
            SELECT 1 FROM public.user_roles ur
            JOIN public.roles r ON r.id = ur.role_id
            WHERE lower(r.name) = 'management'
          ) AS management_exists,
          EXISTS (
            SELECT 1 FROM public.user_roles ur
            JOIN public.roles r ON r.id = ur.role_id
            WHERE ur.user_id = $1 AND lower(r.name) = 'management'
          ) AS actor_is_management,
          EXISTS (
            SELECT 1 FROM public.user_roles ur
            JOIN public.roles r ON r.id = ur.role_id
            WHERE ur.user_id = $1 AND lower(r.name) = 'super administrator'
          ) AS actor_is_super_admin
      `, [actorId]);

      const managementExists = managementResult.rows[0]?.management_exists === true;
      const actorIsManagement = managementResult.rows[0]?.actor_is_management === true;
      const actorIsSuperAdmin = managementResult.rows[0]?.actor_is_super_admin === true;

      if (decision === "phone_verified" && !actorIsSuperAdmin) {
        throw fail(403, "SUPER_ADMIN_REQUIRED",
          "Only the Super Administrator can manually verify an applicant's phone number.");
      }

      if (managementExists && !actorIsManagement && !actorIsSuperAdmin) {
        throw fail(403, "MANAGEMENT_APPROVAL_REQUIRED",
          "Routine membership decisions must be handled by Management or the Super Administrator.");
      }

      const applicationResult = await db.query(`
        SELECT
          id,
          application_reference,
          user_id,
          full_name,
          email,
          phone,
          phone_verified_at,
          phone_verified_by,
          status,
          reviewed_by,
          reviewed_at,
          review_notes
        FROM public.membership_applications
        WHERE id = $1
        FOR UPDATE
      `, [applicationId]);

      if (!applicationResult.rows.length) {
        throw fail(404, "APPLICATION_NOT_FOUND",
          "The membership application was not found.");
      }

      const application = applicationResult.rows[0];

      if (["approved", "rejected"].includes(application.status)) {
        throw fail(409, "APPLICATION_ALREADY_FINAL",
          "This application already has a final decision.");
      }

      if (decision === "phone_verified") {
        if (application.phone_verified_at) {
          throw fail(409, "PHONE_ALREADY_VERIFIED",
            "This applicant's phone number is already marked as verified.");
        }

        await db.query(`
          UPDATE public.membership_applications
          SET phone_verified_at = NOW(),
              phone_verified_by = $1,
              updated_at = NOW()
          WHERE id = $2
        `, [actorId, applicationId]);

        await db.query(`
          INSERT INTO public.audit_logs (
            actor_user_id, action, entity_type, entity_id,
            old_values, new_values, ip_address
          )
          VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7)
        `, [
          actorId,
          "membership_application.phone_verified",
          "membership_application",
          applicationId,
          JSON.stringify({ phone_verified_at: null, phone_verified_by: null }),
          JSON.stringify({ phone_verified_at: "database_timestamp", phone_verified_by: actorId, method: "manual_admin_verification" }),
          req.ip || null
        ]);

        await db.query("COMMIT");
        transactionStarted = false;
        return res.set("Cache-Control", "no-store").json({
          success: true,
          applicationId,
          decision,
          phoneVerifiedAt: new Date().toISOString(),
          phoneVerifiedBy: actorId,
          message: "Phone number manually marked as verified. The verification has been recorded in the audit log."
        });
      }

      if (decision === "approved" && !application.phone_verified_at) {
        throw fail(409, "PHONE_VERIFICATION_REQUIRED",
          "The applicant's phone number must be verified before approval.");
      }

      if (decision === "approved" && !application.user_id) {
        throw fail(409, "APPLICATION_ACCOUNT_MISSING",
          "This application has no linked user account.");
      }

      let membershipNumber = null;

      if (decision === "approved") {
        const year = new Date().getUTCFullYear();

        // Serialize number allocation for this membership year.
        await db.query(
          "SELECT pg_advisory_xact_lock(hashtext($1))",
          [`samcos-membership-number-${year}`]
        );

        const numberResult = await db.query(`
          SELECT COALESCE(
            MAX(SUBSTRING(membership_number FROM $1)::bigint),
            0
          ) AS last_number
          FROM public.members
          WHERE membership_number ~ $2
        `, [
          `^SAM-M-${year}-([0-9]{6})$`,
          `^SAM-M-${year}-[0-9]{6}$`
        ]);

        const nextNumber = Number(numberResult.rows[0].last_number) + 1;

        if (!Number.isSafeInteger(nextNumber) || nextNumber > 999999) {
          throw fail(503, "MEMBERSHIP_NUMBER_EXHAUSTED",
            "A membership number could not be allocated.");
        }

        membershipNumber =
          `SAM-M-${year}-${String(nextNumber).padStart(6, "0")}`;
      }

      await db.query(`
        UPDATE public.membership_applications
        SET
          status = $1,
          reviewed_by = $2,
          reviewed_at = NOW(),
          review_notes = $3,
          updated_at = NOW()
        WHERE id = $4
      `, [decision, actorId, note || null, applicationId]);

      if (decision === "approved") {
        await db.query(`
          INSERT INTO public.members (
            user_id,
            application_id,
            membership_number,
            approved_by
          )
          VALUES ($1, $2, $3, $4)
        `, [
          application.user_id,
          applicationId,
          membershipNumber,
          actorId
        ]);
      }

      await db.query(`
        INSERT INTO public.audit_logs (
          actor_user_id,
          action,
          entity_type,
          entity_id,
          old_values,
          new_values,
          ip_address
        )
        VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7)
      `, [
        actorId,
        `membership_application.${decision}`,
        "membership_application",
        applicationId,
        JSON.stringify({
          status: application.status,
          reviewed_by: application.reviewed_by
        }),
        JSON.stringify({
          status: decision,
          review_notes: note || null,
          membership_number: membershipNumber
        }),
        req.ip || null
      ]);

      await db.query("COMMIT");
      transactionStarted = false;

      let notificationDelivered = null;
      let notificationChannel = null;

      if (decision === "information_requested") {
        const message = `SAMCOS membership application ${application.application_reference || applicationId}: additional information is required. Please sign in to your SAMCOS portal to read the review note and respond.`;
        if (application.email && typeof sendEmail === "function") {
          try {
            const result = await sendEmail({
              to: application.email,
              subject: "Additional information required for your SAMCOS membership application",
              text: `${message}\n\nReview note: ${note}`
            });
            if (result?.accepted === true) {
              notificationDelivered = true;
              notificationChannel = "email";
            }
          } catch (_) {
            // Try the configured SMS adapter as a fallback.
          }
        }
        if (!notificationDelivered && application.phone && typeof sendSms === "function") {
          try {
            const result = await sendSms({
              to: application.phone,
              message: `${message} Please log in to your portal for details.`
            });
            if (result?.accepted === true) {
              notificationDelivered = true;
              notificationChannel = "sms";
            }
          } catch (_) {
            // The review decision remains saved; report delivery failure below.
          }
        }
      }

      const response = {
        success: true,
        applicationId,
        decision,
        membershipNumber,
        message: decision === "approved"
          ? "Membership approved and member account created."
          : decision === "information_requested"
            ? notificationDelivered
              ? `Information request saved and notification accepted by ${notificationChannel}.`
              : "Information request saved, but notification delivery failed. Contact the applicant manually."
            : "Membership application decision saved."
      };

      if (decision === "information_requested") {
        response.notificationDelivered = notificationDelivered === true;
        response.notificationChannel = notificationChannel;
      }

      res.set("Cache-Control", "no-store").json(response);
    } catch (error) {
      if (db && transactionStarted) {
        try {
          await db.query("ROLLBACK");
        } catch (_) {
          // Preserve the original error.
        }
      }

      next(error);
    } finally {
      if (db) db.release();
    }
  };
}

module.exports = {
  createMembershipQueueHandler,
  createMembershipDecisionHandler
};
