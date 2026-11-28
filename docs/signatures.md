# E-signature

Tuffy can collect signatures on a record: a way to show that named people saw a record
exactly as it stood and put their name to it.

It is under **Documents**, **Signatures** in a project.

## What can be signed

- A quality gate, with its criteria and decision
- A final status report
- A change request
- A document, meaning its newest file
- A go/no-go checkpoint in the cutover plan

## Asking for signatures

You need the "request signatures" permission (Admin, Project manager, Functional lead).

1. Open **Signatures** and choose **Ask for signatures**.
2. Pick what to sign, the record, and who signs. Signers must be members of the
   organisation.
3. Choose whether everyone signs at once or one after another, in the order you tick them.

Tuffy takes a copy of the record at that moment and works out its fingerprint, a SHA-256
hash. Signers are emailed, and the request appears under **My work**.

## Signing

1. Open the request and read **What is being signed**. That is the frozen copy.
2. Choose **Email me a code**. A six-digit code goes to the email address on your account.
   It works for ten minutes, and five wrong tries lock it until you ask for a new one.
3. Enter the code and your full name, then choose **Sign**.

You can decline instead, with a reason. Declining ends the request for everyone.

## If the record changes

Before every signature, Tuffy reads the record again and compares fingerprints. If the
record has changed since signatures were requested, the request is marked **Record
changed** and nobody can sign it. Ask for signatures again on the record as it now stands.
For a document, adding a new file counts as a change.

Changes that are only bookkeeping, such as who last approved a change request, do not
count.

## The certificate

When the last person signs, Tuffy creates a one-page PDF certificate and files it in the
document register as a "Sign-off certificate". It names the record, its fingerprint, and
each signer with the name they typed and the time they signed.

## What this is, and is not

- Signing needs a working mail server (see [email.md](email.md)), because the one-time
  code is how Tuffy checks the signer controls their account's email address.
- It is a simple electronic signature with an audit trail. It is **not** a qualified or
  advanced electronic signature under eIDAS or similar laws, and uses no digital
  certificates. Check with your legal team before relying on it for anything that the law
  or a contract requires to be signed in a particular way.
- Signatures are typed names. There is no drawn signature.
- The certificate uses standard PDF fonts, which cover Western European characters. Other
  characters appear as "?" on the certificate; the name is kept correctly in Tuffy.
- Signature requests are not included in a project export.
