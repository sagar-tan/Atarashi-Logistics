"""
Fill the Google Play Data safety CSV for the Atarashi customer app (com.atarashi.customer).

Usage: python scripts/fill_data_safety.py <data_safety_export.csv> <output.csv>

Answers reflect what v0.0.1 actually does:
- Sign-in: phone + OTP (MSG91) or email + password (Supabase). No OAuth.
- Onboarding: full name (required), email (optional), default address + PIN (required),
  business name + GSTIN (optional, business accounts only).
- Bookings: pickup/drop-off addresses typed by the user (no device GPS is read).
- Wallet balance and booking history are stored server-side. No card/UPI data touches us.
- No crash reporting, analytics or ad SDKs. No device identifiers collected.
- Transfers to Supabase, MSG91, Google Maps and Razorpay are service providers acting for us,
  and showing pickup details to the assigned driver is user-initiated, so nothing is "shared".
Optional conditional questions (outside-app accounts, security review, UPI badge, family policy)
stay blank: Play rejects an import that answers them when they don't apply.
"""
import csv
import sys

DELETION_URL = 'https://atarashi-logistics-api.onrender.com/account-deletion'

TOP = {
    ('PSL_DATA_COLLECTION_COLLECTS_PERSONAL_DATA', ''): 'true',
    ('PSL_DATA_COLLECTION_ENCRYPTED_IN_TRANSIT', ''): 'true',
    ('PSL_SUPPORTED_ACCOUNT_CREATION_METHODS', 'PSL_ACM_USER_ID_PASSWORD'): 'true',
    ('PSL_SUPPORTED_ACCOUNT_CREATION_METHODS', 'PSL_ACM_USER_ID_OTHER_AUTH'): 'true',
    ('PSL_ACCOUNT_DELETION_URL', ''): DELETION_URL,
    ('PSL_SUPPORT_DATA_DELETION_BY_USER', 'DATA_DELETION_YES'): 'true',
    ('PSL_DATA_DELETION_URL', ''): DELETION_URL,
}

# data type -> (category question, user control, collection purposes)
DATA_TYPES = {
    'PSL_NAME': ('PSL_DATA_TYPES_PERSONAL', 'REQUIRED', ['PSL_APP_FUNCTIONALITY', 'PSL_ACCOUNT_MANAGEMENT']),
    'PSL_EMAIL': ('PSL_DATA_TYPES_PERSONAL', 'OPTIONAL', ['PSL_APP_FUNCTIONALITY', 'PSL_ACCOUNT_MANAGEMENT']),
    'PSL_USER_ACCOUNT': ('PSL_DATA_TYPES_PERSONAL', 'REQUIRED',
                         ['PSL_APP_FUNCTIONALITY', 'PSL_FRAUD_PREVENTION_SECURITY', 'PSL_ACCOUNT_MANAGEMENT']),
    'PSL_ADDRESS': ('PSL_DATA_TYPES_PERSONAL', 'REQUIRED', ['PSL_APP_FUNCTIONALITY']),
    'PSL_PHONE': ('PSL_DATA_TYPES_PERSONAL', 'REQUIRED',
                  ['PSL_APP_FUNCTIONALITY', 'PSL_FRAUD_PREVENTION_SECURITY', 'PSL_ACCOUNT_MANAGEMENT']),
    'PSL_OTHER_PERSONAL': ('PSL_DATA_TYPES_PERSONAL', 'OPTIONAL', ['PSL_APP_FUNCTIONALITY']),  # business name, GSTIN
    'PSL_PURCHASE_HISTORY': ('PSL_DATA_TYPES_FINANCIAL', 'REQUIRED', ['PSL_APP_FUNCTIONALITY', 'PSL_ACCOUNT_MANAGEMENT']),
}


def answers():
    out = dict(TOP)
    for dt, (category, control, purposes) in DATA_TYPES.items():
        base = f'PSL_DATA_USAGE_RESPONSES:{dt}'
        out[(category, dt)] = 'true'
        out[(f'{base}:PSL_DATA_USAGE_COLLECTION_AND_SHARING', 'PSL_DATA_USAGE_ONLY_COLLECTED')] = 'true'
        out[(f'{base}:PSL_DATA_USAGE_EPHEMERAL', '')] = 'false'
        out[(f'{base}:DATA_USAGE_USER_CONTROL', f'PSL_DATA_USAGE_USER_CONTROL_{control}')] = 'true'
        for p in purposes:
            out[(f'{base}:DATA_USAGE_COLLECTION_PURPOSE', p)] = 'true'
    return out


def main(src, dst):
    with open(src, newline='', encoding='utf-8') as f:
        rows = list(csv.reader(f))
    header, body = rows[0], rows[1:]
    wanted = answers()
    hit = set()
    for row in body:
        key = (row[0], row[1])
        row[2] = wanted.get(key, '')
        if key in wanted:
            hit.add(key)
    missing = set(wanted) - hit
    if missing:
        raise SystemExit(f'rows not found in export: {sorted(missing)}')
    with open(dst, 'w', newline='', encoding='utf-8') as f:
        csv.writer(f, lineterminator='\n').writerows([header, *body])
    print(f'wrote {dst}: {len(hit)} answers across {len(body)} rows')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
