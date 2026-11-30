const { test } = require("node:test");
const assert = require("node:assert/strict");
const rules = require("../utils/scheduleRules");
const scheduleModel = require("../models/scheduleModel");

test("date overrides inherit each NULL setting from the weekly schedule", () => {
    const weekly = { is_open: 1, opening_time: "17:00:00", closing_time: "22:00:00", slot_duration: 30, max_orders_per_slot: 5 };
    const effective = rules.mergeSchedule(weekly, { is_open: 1, opening_time: null, closing_time: null, slot_duration: null, max_orders_per_slot: 2 });
    assert.equal(effective.opening_time, "17:00:00");
    assert.equal(effective.closing_time, "22:00:00");
    assert.equal(effective.slot_duration, 30);
    assert.equal(effective.max_orders_per_slot, 2);
});

test("schedule preview generation validates the interval and creates non-overlapping slots", () => {
    const schedule = { is_open: 1, opening_time: "17:00:00", closing_time: "18:00:00", slot_duration: 30, max_orders_per_slot: 4 };
    const slots = rules.slotsForDate("2026-12-01", schedule);
    assert.deepEqual(slots.map(slot => [slot.start_time, slot.end_time]), [["17:00:00", "17:30:00"], ["17:30:00", "18:00:00"]]);
    assert.throws(() => rules.validateSchedule({ ...schedule, closing_time: "17:50:00" }), error => error.code === "INVALID_SLOT_DURATION");
    assert.throws(() => rules.validateSchedule({ ...schedule, closing_time: "16:00:00" }), error => error.code === "INVALID_SCHEDULE_HOURS");
});

test("schedule edits reject closures, moved pickup times, and capacity below active reservations", () => {
    const reservations = [
        { pickup_date: "2026-12-01", pickup_start_time: "17:00:00", pickup_end_time: "17:30:00" },
        { pickup_date: "2026-12-01", pickup_start_time: "17:00:00", pickup_end_time: "17:30:00" }
    ];
    const week = new Map([[2, { is_open: 1, opening_time: "17:00:00", closing_time: "22:00:00", slot_duration: 30, max_orders_per_slot: 2 }]]);
    assert.doesNotThrow(() => scheduleModel.checkReservations(reservations, week, new Map()));
    assert.throws(() => scheduleModel.checkReservations(reservations, new Map([[2, { ...week.get(2), max_orders_per_slot: 1 }]]), new Map()), error => error.code === "SCHEDULE_RESERVATION_CONFLICT" && error.conflicts[0].reserved === 2);
    assert.throws(() => scheduleModel.checkReservations(reservations, new Map([[2, { ...week.get(2), is_open: 0 }]]), new Map()), error => error.code === "SCHEDULE_RESERVATION_CONFLICT");
    assert.throws(() => scheduleModel.checkReservations(reservations, new Map([[2, { ...week.get(2), slot_duration: 60 }]]), new Map()), error => error.code === "SCHEDULE_RESERVATION_CONFLICT");
});
