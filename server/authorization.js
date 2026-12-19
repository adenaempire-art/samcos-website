function getPortalAccess(roles = []) {
  const isAdmin = roles.includes("admin");
  return {
    staff: isAdmin || roles.some((role) => ["finance", "loans", "management"].includes(role)),
    admin: isAdmin,
    members: roles.includes("management"),
    membershipApplications: roles.includes("management"),
    payments: roles.includes("finance"),
    loans: roles.includes("loans"),
    withdrawals: roles.includes("finance"),
    solar: roles.includes("management"),
    audit: false
  };
}

module.exports = { getPortalAccess };
