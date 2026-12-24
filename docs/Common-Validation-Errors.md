# Common Validation Errors

This guide provides solutions for common template validation errors you might encounter when creating or editing Atomize templates.

## Table of Contents

- [Validation Modes: Lenient vs Strict](#validation-modes-lenient-vs-strict)
- [Estimation Errors](#estimation-errors)
- [Task Count Errors](#task-count-errors)
- [Dependency Errors](#dependency-errors)
- [Repeat Errors](#repeat-errors)
- [Condition Errors](#condition-errors)
- [Schema Errors](#schema-errors)
- [Understanding Error Messages](#understanding-error-messages)

---

## Validation Modes: Lenient vs Strict

Atomize has two validation modes that affect how warnings are treated.

| Mode | Warnings | Usage |
|------|----------|-------|
| **Lenient** (default) | Non-blocking: template is still valid | Development, flexible templates |
| **Strict** | Promoted to errors: template is invalid | Production, CI/CD, team templates |

**Set mode via CLI:**
```bash
atomize validate my-template.yaml --strict    # Warnings become errors
atomize validate my-template.yaml             # Warnings are non-blocking (default)
```

**Set mode in template YAML:**
```yaml
validation:
  mode: "strict"   # or "lenient"
```

See [Validation Modes](./Validation-Modes.md) for a full explanation, including when you need [Online Validation](./Validation-Modes.md#offline-and-online-validation).

---

<!-- atomize:section validation-errors -->

## Estimation Errors

### Total Estimation Does Not Equal 100%

> **Note:** Without `totalEstimationMustBe` or `totalEstimationRange` configured, a mismatched total is a **warning** (not an error) in lenient mode: the template is still usable. It only becomes an error when a strict constraint is configured, or when running in strict mode.

**Error Message** (when `totalEstimationMustBe: 100` is set):
```
Total estimation is 70%, but must be 100%.
💡 Add 30% to existing tasks or create a new task with 30% estimation.
```

**Cause:** Your task estimation percentages don't add up to 100%, and a strict validation constraint requires them to.

A [repeated task](./Template-Reference.md#repeated-tasks) counts once per copy: `repeat: 4` at 10% adds 40% to the total. When the template has repeated tasks, the suggestion ends with "Each copy of a repeated task counts toward this total."

**Solutions:**
1. **Adjust existing tasks:**
   ```yaml
   tasks:
     - title: "Design"
       estimationPercent: 40  # Was 30
     - title: "Development"
       estimationPercent: 60  # Was 40
   ```

2. **Add a new task:**
   ```yaml
   tasks:
     - title: "Design"
       estimationPercent: 30
     - title: "Development"
       estimationPercent: 40
     - title: "Testing"      # New task
       estimationPercent: 30
   ```

### Total Estimation Exceeds 100%

**Error Message:**
```
Total estimation is 120%, but must be 100%.
💡 Reduce task estimations by 20% to reach 100%.
```

**Cause:** Your task estimation percentages exceed 100%.

**Solutions:**
1. **Reduce task percentages proportionally:**
   ```yaml
   tasks:
     - title: "Design"
       estimationPercent: 25  # Was 40
     - title: "Development"
       estimationPercent: 50  # Was 60
     - title: "Testing"
       estimationPercent: 25  # Was 20
   ```

2. **Use the wizard's auto-normalization feature:**
   ```bash
   atomize template create --scratch
   # The wizard will offer to normalize estimations automatically
   ```

3. **Let generation scale the percentages:** set `estimation.normalize: always` to scale them to exactly 100% when tasks are created. The default, `auto`, scales totals below 100% up (for example when a conditional task is skipped) but keeps totals above 100% unless you choose to normalize when the CLI asks. `never` always uses the percentages as written. This changes how tasks are generated, not this validation message, so also relax `totalEstimationMustBe` or `totalEstimationRange` if you've set one.

### Estimation Outside Range

**Error Message:**
```
Total estimation is 80%, but must be between 95% and 105%.
💡 Increase task estimations by 15% to meet the minimum of 95%.
```

**Cause:** Total estimation falls outside the configured acceptable range.

**Solution:**
```yaml
tasks:
  - title: "Task 1"
    estimationPercent: 50  # Increase from 40
  - title: "Task 2"
    estimationPercent: 45  # Increase from 40
```

### Negative or Excessive Estimation

**Error Message:**
```
Estimation percentage cannot be negative.
💡 Estimation percentage cannot be negative. Use a value between 0 and 100.
```

**Cause:** Task has invalid estimation value (negative or > 100).

**Solution:**
```yaml
tasks:
  - title: "Task 1"
    estimationPercent: 50  # Fix: was -10 or 150
```

### Conversion Errors

**Error Messages:**
```
conversion must set exactly one of factor or table
conversion.multipliers requires conversion.table
conversion.multipliers cannot be used when every table key is numeric: '25' would be ambiguous between the key 25 and 2 × 5
```

**Cause:** `estimation.conversion` turns the Parent Estimate into Task hours with either a `factor` or a `table`, not both. `multipliers` (accepting values such as `0.3XL`) only works with a table of non-numeric sizes.

**Solution:**
```yaml
estimation:
  source: "Custom.TShirtSize"
  conversion:
    table: { S: 4, M: 8, L: 20, XL: 40 }
    multipliers: true
```

### Default Parent Estimate Can't Be Converted

**Error Message:**
```
defaultParentEstimation "XXL" is not a key of conversion.table
defaultParentEstimation "M" is not numeric and no conversion.table is set
```

**Cause:** `defaultParentEstimation` is the Parent Estimate assumed with `ifParentHasNoEstimation: use-default`, so it has to go through the same conversion as a real one.

**Solution:** Use one of the table's keys, or a number when there is no table.

### Deprecated `minimumTaskPoints`

**Warning Messages:**
```
minimumTaskPoints is deprecated; the minimum applies in the Task's unit, which may not be points.
Both minimumTaskEstimate and the deprecated minimumTaskPoints are set; minimumTaskEstimate (0.5) is used and minimumTaskPoints (1) is ignored.
```

**Cause:** The minimum is applied to the Task Estimate (hours by default), so it was renamed. The old key still works.

**Solution:** Rename the key to `minimumTaskEstimate`, or remove the duplicate. In VS Code, the quick fix does this for you.

### Estimation Fields in Online Validation

Online Validation (`atomize validate --profile <name>`) checks the estimation settings against your project.

**Errors:**
```
Field "Custom.TShirtSize" not found for work item type "User Story".
Work item type "Sub-task" does not exist in this project. Available types: Bug, Task, User Story.
Field "Custom.Effort" not found for work item type "Task".
Field "Custom.Notes" is a string field; Task Estimates can only be written to numeric fields.
Field "Custom.Points" only accepts a fixed list of values, so calculated Task Estimates can't be written to it.
```

**Warnings** (errors in strict mode):
```
"XXL" is a valid value of "Custom.TShirtSize" but has no conversion; Parent Work Items with it will get blank Task Estimates.
conversion.table key "XXS" is not an allowed value of "Custom.TShirtSize" and will never match.
"Custom.Size" is a free-text field; any value not in the conversion table will leave Tasks unestimated.
Field "Microsoft.VSTS.Common.BacklogPriority" holds a ranking or value, not effort; writing Task Estimates to it will overwrite that.
```

**Solutions:**
- Check the reference names of `estimation.source`, `taskType` and `targetFields`. When connected, the valid fields are offered by the CLI wizard<!-- atomize:feature studio --> and Studio<!-- /atomize:feature -->.
- Write Task Estimates only to writable number fields that aren't picklists, such as `Microsoft.VSTS.Scheduling.RemainingWork` or a custom decimal field.
- Make `conversion.table` keys match the field's allowed values exactly, and add a row for every value your Parent Work Items use.
- With a saved-query filter, declare `workItemTypes` so the source field is checked against the right type.

---

## Task Count Errors

### Too Few Tasks

**Error Message:**
```
Template has 1 task(s), but minimum is 3. Add 2 more task(s).
💡 Add 2 more task(s) to meet the minimum requirement of 3 tasks.
```

**Cause:** Template doesn't have enough tasks to meet minimum requirement.

Each copy of a [repeated task](./Template-Reference.md#repeated-tasks) counts, so one task with `repeat: 3` counts as 3. When the template has repeated tasks, the message says "(counting each repeated copy)", and the suggestion also offers raising a repeat count.

**Solution:**
```yaml
validation:
  minTasks: 3

tasks:
  - title: "Task 1"
    estimationPercent: 33
  - title: "Task 2"      # Added
    estimationPercent: 33
  - title: "Task 3"      # Added
    estimationPercent: 34
```

### Too Many Tasks

**Error Message:**
```
Template has 5 task(s), but maximum is 3. Remove 2 task(s) or increase maxTasks.
💡 Remove 2 task(s) or increase the maxTasks limit to 5.
```

**Cause:** Template has more tasks than the maximum allowed.

Each copy of a [repeated task](./Template-Reference.md#repeated-tasks) counts. With repeated tasks the message reads, for example:
```
Template has 6 task(s) (counting each repeated copy), but maximum is 4. Remove 2 task(s) or increase maxTasks.
💡 Remove 2 task(s), lower a repeat count, or increase the maxTasks limit to 6.
```

**Solutions:**
1. **Remove excess tasks:**
   ```yaml
   tasks:
     - title: "Task 1"
     - title: "Task 2"
     - title: "Task 3"
     # Removed Task 4 and Task 5
   ```

2. **Increase the limit:**
   ```yaml
   validation:
     maxTasks: 5  # Increased from 3
   ```

### At Least One Task Required

**Error Message:**
```
At least one task is required
💡 Add at least one task to the template.
```

**Cause:** Template has no tasks defined.

**Solution:**
```yaml
tasks:
  - title: "Initial Task"
    description: "First task description"
    estimationPercent: 100
```

---

## Dependency Errors

### Non-Existent Task Dependency

**Error Message:**
```
Task depends on non-existent task ID: "setup-db". Available task IDs: "task1", "task2"
💡 Either add a task with id: "setup-db" or update the dependsOn field to reference an existing task ID.
```

**Cause:** A task references a dependency that doesn't exist.

**Solutions:**
1. **Fix the dependency reference:**
   ```yaml
   tasks:
     - id: "task1"
       title: "Setup Database"
       estimationPercent: 30
     - id: "task2"
       title: "Create API"
       estimationPercent: 70
       dependsOn: ["task1"]  # Fixed: was "setup-db"
   ```

2. **Add the missing task:**
   ```yaml
   tasks:
     - id: "setup-db"      # Added missing task
       title: "Setup Database"
       estimationPercent: 30
     - id: "task2"
       title: "Create API"
       estimationPercent: 70
       dependsOn: ["setup-db"]
   ```

### Task Has Dependencies But No ID

**Error Message:**
```
Task "Create API" has dependencies but no id field.
💡 Add an 'id' field to this task, e.g., 'id: "create-api"'
```

**Cause:** A task specifies dependencies but doesn't have an ID itself.

**Solution:**
```yaml
tasks:
  - id: "setup-db"
    title: "Setup Database"
    estimationPercent: 30
  - id: "create-api"     # Added missing ID
    title: "Create API"
    estimationPercent: 70
    dependsOn: ["setup-db"]
```

### Task Referenced But Has No ID

**Error Message:**
```
Task "Setup Database" is referenced by other tasks but has no id field.
💡 Add 'id: "setup-database"' to this task. Referenced by: "Create API", "Write Tests"
```

**Cause:** Other tasks depend on this task, but it doesn't have an ID.

**Solution:**
```yaml
tasks:
  - id: "setup-database"  # Added ID
    title: "Setup Database"
    estimationPercent: 30
  - id: "create-api"
    title: "Create API"
    estimationPercent: 40
    dependsOn: ["setup-database"]
  - id: "write-tests"
    title: "Write Tests"
    estimationPercent: 30
    dependsOn: ["setup-database"]
```

### Circular Dependencies

**Error Message:**
```
Circular dependency detected: task1 -> task2 -> task1
Break the circular dependency by removing one of these dependencies: "task1" depends on "task2", "task2" depends on "task1"
```

**Cause:** Tasks have circular dependency relationships.

**Solution:**
```yaml
# Before (circular):
tasks:
  - id: "task1"
    title: "Task 1"
    dependsOn: ["task2"]  # ❌ Circular!
  - id: "task2"
    title: "Task 2"
    dependsOn: ["task1"]  # ❌ Circular!

# After (fixed):
tasks:
  - id: "task1"
    title: "Task 1"
    # No dependencies
  - id: "task2"
    title: "Task 2"
    dependsOn: ["task1"]  # ✅ Linear dependency
```

---

## Repeat Errors

These errors come from a task's [`repeat`](https://atomize-docs.pages.dev/schema#template.tasks[].repeat) count.

### Repeat Above the Limit

**Error Message:**
```
Task repeats 25 times, but the maximum is 20. Lower repeat or raise validation.maxRepeat.
💡 Lower the repeat count, or raise validation.maxRepeat if the template genuinely needs more copies.
```

**Cause:** A task's `repeat` is above the template's limit, which is 20 unless `validation.maxRepeat` sets another value. The limit guards against a typo creating many Tasks at once.

**Solutions:**
1. **Lower the count:**
   ```yaml
   tasks:
     - title: "Add review conclusions"
       estimationPercent: 4
       repeat: 20             # Was 25
   ```

2. **Raise the limit** when the template really needs more copies:
   ```yaml
   validation:
     maxRepeat: 25
   ```

### Repeated Task With Dependencies

**Error Message:**
```
A repeated task cannot have dependsOn. Remove repeat or dependsOn from this task.
💡 Remove dependsOn from the repeated task, or remove repeat and define each copy as its own task.
```

**Cause:** A task has both `repeat` and `dependsOn`. A dependency links two single Work Items, and a repeated task's copies have no single Work Item to link.

**Solutions:**
1. **Drop the dependency:**
   ```yaml
   tasks:
     - id: "implement"
       title: "Implement"
       estimationPercent: 60
     - title: "Add review conclusions"
       estimationPercent: 10
       repeat: 4               # dependsOn removed
   ```

2. **Write the copies as separate tasks** when each needs its own dependency.

### Dependency on a Repeated Task

**Error Message:**
```
Task depends on "review", which is repeated. A task cannot depend on a repeated task.
💡 Remove "review" from dependsOn, or remove repeat from task "review".
```

**Cause:** A task lists a repeated task's `id` in its `dependsOn`. There's no single copy to depend on.

**Solution:**
```yaml
tasks:
  - id: "review"
    title: "Add review conclusions"
    estimationPercent: 10
    repeat: 4
  - id: "merge"
    title: "Merge"
    estimationPercent: 60     # dependsOn: ["review"] removed
```

### Invalid Repeat Count

**Error Message:**
```
Repeat count must be at least 1
Repeat count must be a whole number
```

**Cause:** `repeat` is 0, negative or fractional. Use a whole number of at least 1, or remove `repeat` for a single Task.

---

## Condition Errors

### Invalid Condition Syntax

**Error Message:**
```
Invalid input for condition
💡 Conditions use structured objects such as `field`, `customField`, `all`, and `any`.
```

**Cause:** Condition uses the old string expression syntax instead of the structured condition format Atomize validates now.

**Solutions:**
1. **Use parent variables:**
   ```yaml
   tasks:
     - title: "Backend Task"
       estimationPercent: 50
       condition:
         field: "tags"
         operator: "contains"
         value: "backend"
   ```

2. **Use custom fields:**
   ```yaml
   tasks:
     - title: "High Priority Task"
       estimationPercent: 30
       condition:
         customField: "Custom.Priority"
         operator: "equals"
         value: "High"
   ```

3. **Combine conditions:**
   ```yaml
   tasks:
     - title: "Complex Condition"
       estimationPercent: 40
       condition:
         all:
           - field: "tags"
             operator: "contains"
             value: "api"
           - field: "estimation"
             operator: "gt"
             value: 5
   ```

**Valid Operators:**
- `contains` / `not-contains`
- `equals` / `not-equals`
- `gt` / `lt` / `gte` / `lte`
- `all` / `any`

### Unsupported Operator on Tags

**Error Message:**
```
Field "tags" is multi-value; only "contains"/"not-contains" are supported (got "equals").
```

**Cause:** A Parent Work Item has many tags, so a tag condition can only check whether one is present.

**Solution:**
```yaml
condition:
  field: "tags"
  operator: "contains"   # was: equals
  value: "backend"
```

### Numeric Operator on a Non-Numeric Parent Estimate

**Error Message** (at generation, the task is skipped):
```
cannot compare the Parent Estimate "L" with "gt" because it is not numeric; use equals or not-equals for categories
```

Online Validation warns about this before you generate:
```
This condition compares estimation numerically, but "Custom.TShirtSize" holds text values; it will skip the task for any non-numeric Parent Estimate.
```

**Cause:** `field: estimation` compares the raw Parent Estimate, before any conversion. When it is a size such as `L`, `gt`/`lt`/`gte`/`lte` have nothing to compare.

**Solution:** Compare categories by value:
```yaml
condition:
  any:
    - { field: "estimation", operator: "equals", value: "L" }
    - { field: "estimation", operator: "equals", value: "XL" }
```

---

## Schema Errors

### Missing Required Field

**Error Message:**
```
Task title is required
💡 This field cannot be empty. Please provide a value.
```

**Cause:** A required field is missing or empty.

**Solution:**
```yaml
tasks:
  - title: "My Task"    # Added required title
    estimationPercent: 100
```

### Invalid Email Format

**Error Message:**
```
Invalid email
💡 Use a valid email address format (e.g., user@example.com) or the special value "@Me".
```

**Cause:** Email field has invalid format.

**Solutions:**
1. **Use valid email:**
   ```yaml
   filter:
     assignedTo: ["john.doe@example.com"]
   ```

2. **Use @Me macro:**
   ```yaml
   filter:
     assignedTo: ["@Me"]  # Refers to current user
   ```

### Type Mismatch

**Error Message:**
```
Expected a number but received string.
💡 Expected a number but received string. Remove quotes from numeric values.
```

**Cause:** Field has wrong type (e.g., string instead of number).

**Solutions:**
```yaml
# Wrong:
tasks:
  - title: "Task"
    estimationPercent: "50"  # ❌ String

# Correct:
tasks:
  - title: "Task"
    estimationPercent: 50    # ✅ Number
```

<!-- /atomize:section -->

---

<!-- atomize:section validation-messages -->

## Understanding Error Messages

### Error Message Format

Each finding names the part of the Template it's about, followed by the message:

```
Template validation failed [Lenient]

Errors:
  • tasks: Total estimation is 70%, but must be 100%.
  • tasks.0.dependsOn: Task depends on non-existent task ID: "design".

Fix the errors above and try again.
```

`tasks.0` is the first task. Most findings also carry a suggested fix. The VS Code Validation Report shows it under each finding, and `atomize validate --output json` includes it as `suggestion`:

```json
{"path":"tasks","message":"Total estimation is 70%, but must be 100%.","code":"INVALID_TOTAL_ESTIMATION","suggestion":"Add 30% to existing tasks or create a new task with 30% estimation."}
```

### Error vs Warning

- **Errors** block the Template from being used. Fix them.
- **Warnings** don't block it in lenient mode, but the Template may not behave as you expect. In strict mode they are errors too.

A valid Template with warnings reports them after its summary:

```
Template is valid! [Lenient]

Warnings:
  • tasks[*].customFields: 1 task(s) have custom fields that could not be verified. Run with --profile <name> (or choose Online when prompted) to validate field names, types, and picklist values.
```

### Validation Commands

**Validate a template:**
```bash
atomize validate my-template.yaml
```

**Strict validation (promotes warnings to errors):**
```bash
atomize validate my-template.yaml --strict
```

**Validation in CI/CD:** `atomize validate` checks one Template per run and exits with `0` when it's valid and `1` when it isn't.
```bash
for template in templates/*.atomize.yaml; do
  atomize validate "$template" --strict || exit 1
done
echo "All templates valid!"
```

<!-- /atomize:section -->

---

<!-- atomize:section validation-quick-reference -->

## Quick Reference

| Error Type | Key Indicator | Quick Fix |
|------------|---------------|-----------|
| Estimation too low | "Add X%" | Increase task percentages or add tasks |
| Estimation too high | "Reduce X%" | Decrease task percentages |
| Too few tasks | "Add X more task(s)" | Add more tasks |
| Too many tasks | "Remove X task(s)" | Remove tasks or increase limit |
| Invalid dependency | "non-existent task ID" | Fix ID or add missing task |
| Missing ID | "no id field" | Add `id: "task-name"` |
| Circular dependency | "Circular dependency detected" | Remove one dependency from cycle |
| Repeat too high | "Task repeats X times, but the maximum is Y" | Lower `repeat` or raise `validation.maxRepeat` |
| Repeat with dependencies | "A repeated task cannot have dependsOn" | Remove `dependsOn` or `repeat` |
| Depends on a repeated task | "which is repeated" | Remove it from `dependsOn` |
| Invalid condition | "structured object" | Use `field` / `customField` conditions |
| Tag operator | "is multi-value" | Use `contains` / `not-contains` |
| Category estimate compared numerically | "is not numeric" | Use `equals` / `not-equals` with the size |
| Conversion | "exactly one of factor or table" | Keep either `factor` or `table` |
| Estimation field (Online) | "not found for work item type" | Fix the reference name or `workItemTypes` |
| Uncovered size (Online) | "has no conversion" | Add the value to `conversion.table` |
| Deprecated key | "minimumTaskPoints is deprecated" | Rename to `minimumTaskEstimate` |
| Invalid email | "Invalid email" | Use valid email or "@Me" |
| Wrong type | "Expected X but received Y" | Fix value type (number vs string) |

---

## Getting Help

If you encounter an error not covered here:

1. **Check the error message suggestion** - It often contains the exact fix needed
2. **Run with --strict** - Promotes warnings to errors for a complete picture
3. **Use the template wizard** - Interactive mode catches errors as you type
4. **Validate incrementally** - Test after each change

**Report Issues:**
- GitHub: https://github.com/Simao-Pereira-Gomes/Atomize/issues
- Include: Error message, template YAML, and validation output

<!-- /atomize:section -->

---

## See Also

- [Schema Reference](https://atomize-docs.pages.dev/schema) - Field constraints and runtime rules
- [Template Reference](./Template-Reference.md) - Behaviour and worked examples
- [Validation Modes](./Validation-Modes.md) - Strict vs lenient validation explained
- [Workflows](./Workflows.md) - Template validation and preview workflows
- [Template Creation](./Template-Creation.md) - Catalog, wizard, AI-assisted, and mixin workflows
