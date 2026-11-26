from pathlib import Path
import re
import sys

root = Path(__file__).resolve().parent
app = (root / "src/App.tsx").read_text()
css = (root / "src/App.css").read_text()
paths = (root / "src/app-paths.ts").read_text()

errors = []

fields = [
    "login-password",
    "reset-new-password",
    "reset-confirm-password",
    "registration-password",
    "registration-confirm",
]

for field in fields:
    marker = f'<input id="{field}"'

    if app.count(marker) != 1:
        errors.append(f"{field}: input missing or duplicated")
        continue

    start = app.index(marker)
    end = app.find("/>", start)

    if end < 0:
        errors.append(f"{field}: input not closed")
        continue

    field_code = app[start:end]

    if 'visiblePasswords["' + field + '"]' not in field_code:
        errors.append(f"{field}: visibility state missing")

    if field != "login-password":
        if "minLength={8}" not in field_code:
            errors.append(f"{field}: 8-character minimum missing")

    if "maxLength={128}" not in field_code:
        errors.append(f"{field}: maximum length missing")

    toggle = (
        f'onToggle={{() => togglePasswordVisibility("{field}")}}'
    )

    if app.count(toggle) != 1:
        errors.append(f"{field}: eye toggle missing")

if app.count('className="bcc-password-field"') != 5:
    errors.append("Password field wrappers must equal five")

if app.count("<PasswordVisibilityToggle") != 5:
    errors.append("Password eye controls must equal five")

if ".bcc-password-field {" not in css:
    errors.append("Password wrapper CSS missing")

if ".bcc-password-eye {" not in css:
    errors.append("Password eye CSS missing")

if "isResetPasswordPath" not in paths:
    errors.append("Reset-password route detection missing")

if errors:
    print("AUTHENTICATION REGRESSION: FAILED")
    for error in errors:
        print("FAIL:", error)
    sys.exit(1)

print("AUTHENTICATION REGRESSION: PASSED")
print("PASSWORD FIELDS: 5")
print("PASSWORD VISIBILITY CONTROLS: 5")
print("PASSWORD POLICY: 8-128 CHARACTERS")
print("FRONTEND RESET ROUTE DETECTION: PRESENT")
print("STEP 191 COMPLETE")
