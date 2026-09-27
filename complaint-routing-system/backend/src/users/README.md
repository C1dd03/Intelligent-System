# users module

Step 3: a read-only `UsersRepository.findById(userId)` used by `ActorGuard`
(the development identity placeholder, header `X-Actor-Id`). There are no user
endpoints and no credentials in this step.

Step 4 adds accounts, roles management, login and JWT, and replaces the guard's
identity source; the reviewer identity recorded on every decision
(`reviews.reviewer_id`) stays the same column.

For manual testing the owner creates a user with the owner role:

```
psql -h localhost -U complaints_owner -d complaints -c "INSERT INTO users (username, display_name, role) VALUES ('reviewer1','Reviewer One','reviewer') RETURNING user_id;"
```

Must not: retrain or modify the model, change categories or routing rules, or route automatically.
