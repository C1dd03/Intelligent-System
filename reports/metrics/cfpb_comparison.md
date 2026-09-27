# CFPB Secondary Check -- genuine consumer prose

**This is the SECONDARY dataset.** Different domain (financial services), different labels, different routing table. It is never merged with NYC 311 and never shares a vectorizer or model. NYC 311 remains the primary research dataset.

## Why this check exists

NYC 311 contains no citizen-written narrative -- its text is controlled-vocabulary picklist values averaging under three words. This corpus is real consumer prose (mean 225 words, median 160), so it tests the same pipeline on the kind of input the system is ultimately meant to handle.

## Provenance -- archived snapshot

The CFPB **ceased publishing consumer complaint narratives on 14 August 2026**. Verified directly: of six search-API parameter combinations, five returned HTTP 200 with the same 15 fields and no narrative (the sixth, `field=complaint_what_happened`, returned HTTP 400); its CSV export and the 345 MB bulk export return the same 15 columns with no narrative field. Per-route HTTP statuses and field lists are recorded in `reports/metrics/cfpb_access_probe.json`; the bulk-export check was performed by the earlier downloader's gate on 2026-09-20 (console output not persisted). This check therefore uses a **pre-cessation archived snapshot** (`liri-uzh/cfpb-complaints-mini`, HuggingFace). The underlying data is a US federal government work in the public domain. It does **not** represent the current contents of the live CFPB database.

## Method

Identical to the primary track: same `preprocessing.py`, same TF-IDF settings, same four classifiers, same metrics, same seed (42). Single stratified 80/20 split -- narratives are unique free text, so the primary track's descriptor-disjoint split has no analogue here. Train/test text overlap was verified to be zero.

- Rows: **7,976**
- Categories: **8**
- Train / test: 6,380 / 1,596

## Results

| Model | Accuracy | Precision (macro) | Recall (macro) | F1 (macro) | F1 (wtd) | TF-IDF terms |
| --- | --- | --- | --- | --- | --- | --- |
| Logistic Regression | 0.8327 | 0.8266 | 0.8209 | 0.8232 | 0.8329 | 74270 |
| Decision Tree | 0.6454 | 0.6236 | 0.6357 | 0.6287 | 0.6434 | 74270 |
| Random Forest | 0.8039 | 0.8094 | 0.7771 | 0.788 | 0.8025 | 74270 |
| Linear SVM | 0.8415 | 0.837 | 0.8227 | 0.8285 | 0.8411 | 74270 |

## Dominant misclassification patterns

### Logistic Regression

| actual | predicted | count | pct_of_actual_class |
| --- | --- | --- | --- |
| Money Transfer | Bank Account | 47 | 19.6 |
| Bank Account | Money Transfer | 40 | 16.7 |
| Debt Collection | Credit Reporting | 22 | 9.5 |
| Credit Reporting | Debt Collection | 17 | 8.9 |
| Bank Account | Credit Card | 16 | 6.7 |
| Credit Card | Bank Account | 15 | 9.1 |

### Decision Tree

| actual | predicted | count | pct_of_actual_class |
| --- | --- | --- | --- |
| Bank Account | Money Transfer | 67 | 27.9 |
| Money Transfer | Bank Account | 57 | 23.8 |
| Bank Account | Credit Card | 33 | 13.8 |
| Debt Collection | Credit Reporting | 31 | 13.4 |
| Credit Reporting | Debt Collection | 29 | 15.2 |
| Money Transfer | Credit Card | 25 | 10.4 |

### Random Forest

| actual | predicted | count | pct_of_actual_class |
| --- | --- | --- | --- |
| Money Transfer | Bank Account | 56 | 23.3 |
| Bank Account | Money Transfer | 44 | 18.3 |
| Debt Collection | Credit Reporting | 23 | 9.9 |
| Credit Card | Bank Account | 17 | 10.4 |
| Bank Account | Credit Card | 16 | 6.7 |
| Credit Card | Credit Reporting | 12 | 7.3 |

### Linear SVM

| actual | predicted | count | pct_of_actual_class |
| --- | --- | --- | --- |
| Money Transfer | Bank Account | 43 | 17.9 |
| Bank Account | Money Transfer | 37 | 15.4 |
| Debt Collection | Credit Reporting | 18 | 7.8 |
| Credit Card | Bank Account | 16 | 9.8 |
| Bank Account | Credit Card | 15 | 6.2 |
| Credit Reporting | Debt Collection | 14 | 7.3 |

## Routing

A separate, project-defined routing table maps these categories to financial-services departments. As in the primary system, routing is an ordinary lookup consulted only after the model has predicted:

| Category | Department |
| --- | --- |
| Bank Account | Retail Banking Support |
| Credit Card | Card Services Department |
| Credit Reporting | Credit Bureau Disputes Unit |
| Debt Collection | Collections Compliance Team |
| Money Transfer | Payments & Transfers Team |
| Mortgage | Mortgage Servicing Department |
| Prepaid Card | Card Services Department |
| Student Loan | Education Lending Department |

These department names are **project-defined** and are not the structure of the CFPB or of any financial institution.
