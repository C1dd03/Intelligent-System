# reviews module

Structure phase: empty on purpose; registered in app.module.ts when implemented.

Responsibility: human decisions (confirmed / corrected / referred), append-only, stored beside the prediction with final_category and final_department kept separate from the predicted ones.

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
