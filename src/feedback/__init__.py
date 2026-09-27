"""Feedback capture and human validation around the UNCHANGED deployed model.

    complaint submitted
        -> predict.ComplaintRouter (deployed pipeline, threshold from metadata)
        -> prediction record stored, immutable
        -> reviewer confirms / corrects / refers
        -> final decision stored beside (never over) the prediction
        -> confirmed and corrected records exported later as a versioned,
           duplicate-grouped, labelled free-text dataset

Design rules enforced by this package (and by its tests):

  * The ML model, its threshold, preprocessing, categories and routing table
    are used as they are; nothing here fits, tunes or replaces anything.
  * `predicted_category` / `predicted_department` are stored separately from
    `final_category` / `final_department`. Prediction rows cannot be updated
    or deleted (SQLite triggers). A second opinion is a new review row.
  * A human correction of the category is routed with the existing
    `routing.route`, so the department always follows the same table.
  * Nothing retrains automatically. Export produces a file and a manifest;
    what happens to that file is a separate, later decision.

Modules
-------
    settings   paths and constants (does not touch config.py)
    schema     SQLite DDL, including the immutability triggers
    store      FeedbackStore: all reads and writes
    service    ComplaintService: router + store, model identity, timing
    dataset    versioned export with duplicate / near-duplicate grouping
    api        stdlib HTTP JSON API and the static review page
"""
