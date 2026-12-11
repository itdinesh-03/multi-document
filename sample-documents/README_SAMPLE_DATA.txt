MULTI-DOCUMENT INTELLIGENCE WORKBENCH — SYNTHETIC TEST PACK

All names, identifiers, addresses, people, amounts and records in this pack are fictional.
Do not treat these files as real legal, banking, tax or financial documents.

FILES
01 Company Application Form (PDF)
02 Company Registration Certificate (PDF)
03 Financial Statement 2025 (PDF)
04 Bank Statement Summary (PDF)
05 Business Licence (PDF)
06 Company Details (TXT)
07 Financial Report (CSV)
08 Employee Details (CSV)
09 Tax Information (TXT)
10 Supporting Documents (TXT)

INTENTIONAL TEST CASES
- Company name variation: "ABC Technologies Ltd" vs "ABC Technology Ltd".
- Address variation: Surat vs Ahmedabad.
- Revenue variation: INR 5,000,000; INR 4,800,000; INR 4,500,000; INR 4,700,000.
- Employee count variation: 25 vs 30 in Financial_Report? The CSV contains employee rows, not a total; compare carefully.
- Licence expiry: 30 June 2025; supporting document asks for a current renewed licence, which is not included.
- Missing registration/licence details in some documents.

SUGGESTED FIRST TEST
Upload files 01, 02, 05 and 06, then ask:
"Compare company names, registration numbers, addresses and licence details. Identify mismatches and cite each source document and page."

SUGGESTED FINANCIAL TEST
Upload files 01, 03, 04, 07 and 09, then ask:
"Compare all revenue and financial figures. Normalize currency and units, identify differences, and cite the source document and page or CSV row."

The expected result is a set of potential discrepancies requiring human review, not a legal or financial conclusion.
