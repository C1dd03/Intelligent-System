# contracts — the single source of truth for shared shapes

Frontend `types/`, backend DTOs and the ML service schemas must agree. Rather
than hand-copying fields into three languages, the shapes are written once
here as JSON Schema and each layer derives from them (code generation or
validation in later phases).

| File | Describes | Derived from (existing, unchanged) |
|---|---|---|
| `prediction-record.schema.json` | what the ML service returns and the backend stores immutably | `src/predict.py::ComplaintRouter.predict` output + model identity in `src/feedback/service.py` |
| `review-record.schema.json` | a human decision stored beside a prediction | `src/feedback/schema.py` (`reviews` table) |
| `openapi/` | the backend's public API and the ML service's internal API (to be written in their implementation steps) | — |

Rules encoded here: `predicted_category` / `predicted_department` live in the
prediction record; `final_category` / `final_department` live in the review
record; the threshold is reported, never accepted as input; confidence is
labelled with its type.
