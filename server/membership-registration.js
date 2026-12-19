"use strict";
const crypto = require("node:crypto");

function createMembershipRegistrationHandler({ signUp, deleteAuthUser, transaction, checkOrigin }) {
  return async function membershipRegistration(req, res) {
    let createdUserId = null;
    const text = (value, label, max = 500) => {
      const result = String(value ?? "").trim();
      if (!result || result.length > max) {
        const error = new Error(`${label} is required and must not exceed ${max} characters.`);
        error.status = 400;
        throw error;
      }
      return result;
    };

    try {
      if (typeof checkOrigin === "function") checkOrigin(req);
      const body = req.body || {};
      const fullName = text(body.fullName, "Full name", 160);
      const email = text(body.email, "Email", 254).toLowerCase();
      const phone = text(body.phone, "Phone number", 40);
      const password = String(body.password || "");
      const dateOfBirth = text(body.dateOfBirth, "Date of birth", 10);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: "Enter a valid email address." });
      if (password.length < 12 || password.length > 128) return res.status(400).json({ error: "Password must contain 12 to 128 characters." });
      const parsedDate = new Date(`${dateOfBirth}T00:00:00.000Z`);
      const today = new Date().toISOString().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) || Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== dateOfBirth || dateOfBirth > today) {
        return res.status(400).json({ error: "Enter a valid date of birth." });
      }
      if (body.declarationAccepted !== true && body.declarationAccepted !== "on") return res.status(400).json({ error: "Accept the membership declaration before submitting." });
      const gender = text(body.gender, "Gender", 40);
      const occupation = text(body.occupation, "Occupation", 160);
      const nextOfKin = text(body.nextOfKin, "Next of kin", 160);
      const identificationType = text(body.identificationType, "Identification type", 80);
      const identificationNumber = text(body.identificationNumber, "Identification number", 120);
      const residentialAddress = text(body.address, "Residential address", 500);
      const { data, error } = await signUp(email, password, fullName);
      if (error || !data?.user?.id) return res.status(400).json({ error: "Account registration could not be completed. Check the details and try again." });
      if (Array.isArray(data.user.identities) && data.user.identities.length === 0) return res.status(409).json({ error: "An account already exists for this email address." });
      createdUserId = data.user.id;
      const applicationReference = `SAM-${crypto.randomUUID().replace(/-/g, "").slice(0, 12).toUpperCase()}`;
      const application = await transaction(async (client) => {
        const result = await client.query(
          `INSERT INTO membership_applications (application_reference,user_id,full_name,email,phone,residential_address,date_of_birth,occupation,gender,next_of_kin,identification_type,identification_number,membership_declaration_accepted_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,NOW())
           RETURNING id, application_reference, status, created_at`,
          [applicationReference, createdUserId, fullName, email, phone, residentialAddress, dateOfBirth, occupation, gender, nextOfKin, identificationType, identificationNumber]
        );
        const savedApplication = result.rows[0];
        await client.query(
          `INSERT INTO audit_logs (actor_user_id,action,entity_type,entity_id,old_values,new_values,ip_address)
           VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7)`,
          [createdUserId, "membership_application.submitted", "membership_application", savedApplication.id,
            JSON.stringify({}), JSON.stringify({ application_reference: savedApplication.application_reference, status: savedApplication.status }), req.ip || null]
        );
        return savedApplication;
      });
      createdUserId = null;
      return res.status(201).json({ application, emailConfirmationRequired: !data.session });
    } catch (error) {
      if (createdUserId) {
        try {
          // The account archive migration deliberately changes Auth FK cascade targets.
          // After Auth deletion, explicitly remove the auto-created profile and any roles
          // so a failed registration cannot leave personal data attached to an archived UUID.
          await deleteAuthUser(createdUserId);
          await transaction(async (client) => {
            await client.query("DELETE FROM public.user_roles WHERE user_id=$1", [createdUserId]);
            await client.query("DELETE FROM public.profiles WHERE id=$1", [createdUserId]);
          });
        } catch {
          console.error("Registration cleanup failed for a newly created Auth user.");
        }
      }
      if (error.code === "23505") return res.status(409).json({ error: "An account or membership application already exists for these details." });
      console.error("Membership registration failed:", error.message);
      return res.status(error.status || 500).json({ error: error.status ? error.message : "Membership registration could not be completed." });
    }
  };
}
module.exports = { createMembershipRegistrationHandler };
