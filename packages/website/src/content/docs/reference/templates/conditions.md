---
title: Add conditions
description: Create a task only for matching Parent Work Items, or change its estimation percentage, with simple and compound conditions evaluated against each Parent Work Item.
editUrl: false
---

Conditions are checked against each Parent Work Item when you preview or generate. They decide whether a task is created and which percentage it receives. They never change the Parent Work Item.

<!-- atomize:include template-conditional-tasks -->

<!-- atomize:include template-conditional-estimation -->

<!-- atomize:include template-yaml-anchors -->

## Look up fields

- [`tasks[].condition`](/reference/templates/schema/#template.tasks[].condition): simple and compound clauses and their operators.
- [`tasks[].estimationPercentCondition`](/reference/templates/schema/#template.tasks[].estimationPercentCondition): ordered percentage overrides.

Conditions on `estimation` compare the raw Parent Estimate. See [Estimate Tasks](/reference/templates/estimation/#estimation-terms) for how it differs from the Task Estimate.
