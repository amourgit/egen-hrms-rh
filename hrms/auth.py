# Copyright (c) 2026, EGEN
# License: MIT. See LICENSE

import frappe

BASE_ROLES = ("Desk User",)
EMPLOYEE_ROLES = ("Employee Self Service", "Employee")


def on_social_login(user, provider, claims):
	"""Provision EGEN SSO users (Keycloak realm) as desk users.

	Frappe creates social-login users as Website Users with an auto-derived
	username and no roles. For our directory-backed realm we instead want the
	LDAP uid (preferred_username) as username, System User access, and the
	employee self-service roles when an Employee record matches the email.
	"""
	if provider != "keycloak":
		return

	# The back-channel logout token identifies the user by "sub" only.
	if claims.get("sub"):
		frappe.db.set_global(f"egen_oidc_sub:{claims['sub']}", user)

	doc = frappe.get_doc("User", user)

	username = (claims.get("preferred_username") or "").strip()
	if username and doc.username != username:
		existing = frappe.db.get_value(
			"User",
			{"username": username, "name": ["!=", doc.name]},
			"name",
		)
		if not existing:
			doc.username = username

	if doc.user_type != "System User":
		doc.user_type = "System User"

	is_employee = link_employee(doc, claims.get("email") or doc.email)

	# A System User needs at least one desk-access role or Frappe demotes it back
	# to Website User on save; Desk User is the minimal baseline for SSO users.
	roles = list(BASE_ROLES) + (list(EMPLOYEE_ROLES) if is_employee else [])
	have = {r.role for r in doc.roles}
	for role in roles:
		if frappe.db.exists("Role", role) and role not in have:
			doc.append("roles", {"role": role})

	doc.flags.ignore_permissions = True
	doc.save()


def link_employee(user, email):
	"""Link the User to an unlinked Employee record with the same email, if any."""
	email = (email or "").strip().lower()
	if not email:
		return False

	emp_name = frappe.db.get_value(
		"Employee",
		{"user_id": ["is", "not set"], "personal_email": email},
		"name",
	)
	if not emp_name:
		emp_name = frappe.db.get_value(
			"Employee",
			{"user_id": ["is", "not set"], "company_email": email},
			"name",
		)
	if not emp_name:
		return frappe.db.exists("Employee", {"user_id": user.name})

	emp = frappe.get_doc("Employee", emp_name)
	emp.user_id = user.name
	emp.flags.ignore_permissions = True
	emp.save()
	return True
