import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import Employee from "../src/models/Employee.js";
import Team from "../src/models/Team.js";
import WorkAssignment from "../src/models/WorkAssignment.js";
import {
    isWorkStatusTransitionAllowed,
    updateMyWorkStatus,
    reviewWorkAssignment,
    delegateWorkAssignment,
    createWorkAssignment,
    getTeamLeaderWorkFilter
} from "../src/controllers/workAssignmentController.js";

const IDS = {
    employee: "64b000000000000000000201",
    otherEmployee: "64b000000000000000000202",
    manager: "64b000000000000000000203",
    department: "64b000000000000000000204",
    otherDepartment: "64b000000000000000000205",
    team: "64b000000000000000000206",
    assignment: "64b000000000000000000207"
};

const originals = {
    employeeFindOne: Employee.findOne,
    teamFindOne: Team.findOne,
    workFindOne: WorkAssignment.findOne,
    workFindById: WorkAssignment.findById,
    workCount: WorkAssignment.countDocuments,
    workFindOneAndUpdate: WorkAssignment.findOneAndUpdate
};

const response = () => ({
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
});

const request = (overrides = {}) => ({
    params: { id: IDS.assignment },
    query: {},
    body: {},
    user: {
        userId: IDS.manager,
        employeeId: IDS.employee,
        role: "employee"
    },
    ...overrides
});

const employeeQuery = (value) => ({
    select() { return this; },
    populate() { return this; },
    then(resolve, reject) { return Promise.resolve(value).then(resolve, reject); }
});

test("work status transition matrix blocks skipped and terminal-state transitions", () => {
    assert.equal(isWorkStatusTransitionAllowed("assigned", "accepted"), true);
    assert.equal(isWorkStatusTransitionAllowed("assigned", "in_progress"), true);
    assert.equal(isWorkStatusTransitionAllowed("in_progress", "submitted_for_review"), true);
    assert.equal(isWorkStatusTransitionAllowed("rework_required", "in_progress"), true);
    assert.equal(isWorkStatusTransitionAllowed("assigned", "submitted_for_review"), false);
    assert.equal(isWorkStatusTransitionAllowed("accepted", "completed"), false);
    assert.equal(isWorkStatusTransitionAllowed("submitted_for_review", "in_progress"), false);
    assert.equal(isWorkStatusTransitionAllowed("completed", "in_progress"), false);
});

test("employee cannot update work assigned to another employee", async () => {
    let capturedFilter;
    let updateCalled = false;
    WorkAssignment.findOne = async (filter) => { capturedFilter = filter; return null; };
    WorkAssignment.findOneAndUpdate = async () => { updateCalled = true; };
    try {
        const res = response();
        await updateMyWorkStatus(request({
            body: { status: "in_progress" },
            user: { userId: IDS.employee, employeeId: IDS.employee, role: "employee" }
        }), res);
        assert.equal(res.statusCode, 404);
        assert.equal(capturedFilter.assignedTo, IDS.employee);
        assert.equal(updateCalled, false);
    } finally {
        WorkAssignment.findOne = originals.workFindOne;
        WorkAssignment.findOneAndUpdate = originals.workFindOneAndUpdate;
    }
});

test("assigned work cannot skip directly to submitted for review", async () => {
    let childCountCalled = false;
    let updateCalled = false;
    WorkAssignment.findOne = async () => ({
        _id: new mongoose.Types.ObjectId(IDS.assignment),
        status: "assigned",
        version: 0,
        assignedTo: new mongoose.Types.ObjectId(IDS.employee)
    });
    WorkAssignment.countDocuments = async () => { childCountCalled = true; return 0; };
    WorkAssignment.findOneAndUpdate = async () => { updateCalled = true; };
    try {
        const res = response();
        await updateMyWorkStatus(request({
            body: { status: "submitted_for_review" },
            user: { userId: IDS.employee, employeeId: IDS.employee, role: "employee" }
        }), res);
        assert.equal(res.statusCode, 409);
        assert.match(res.body.message, /Cannot change work status/);
        assert.equal(childCountCalled, false);
        assert.equal(updateCalled, false);
    } finally {
        WorkAssignment.findOne = originals.workFindOne;
        WorkAssignment.countDocuments = originals.workCount;
        WorkAssignment.findOneAndUpdate = originals.workFindOneAndUpdate;
    }
});

test("review request is scoped to the authenticated reviewer", async () => {
    let capturedFilter;
    let updateCalled = false;
    WorkAssignment.findOne = async (filter) => { capturedFilter = filter; return null; };
    WorkAssignment.findOneAndUpdate = async () => { updateCalled = true; };
    try {
        const res = response();
        await reviewWorkAssignment(request({
            body: { decision: "approve" },
            user: { userId: IDS.employee, employeeId: IDS.employee, role: "employee" }
        }), res);
        assert.equal(res.statusCode, 404);
        assert.equal(capturedFilter.reviewer, IDS.employee);
        assert.equal(updateCalled, false);
    } finally {
        WorkAssignment.findOne = originals.workFindOne;
        WorkAssignment.findOneAndUpdate = originals.workFindOneAndUpdate;
    }
});

test("team leader cannot delegate a parent assignment owned by another employee", async () => {
    let employeeLookupCalled = false;
    WorkAssignment.findById = async () => ({
        assignedTo: new mongoose.Types.ObjectId(IDS.otherEmployee),
        status: "assigned",
        team: new mongoose.Types.ObjectId(IDS.team)
    });
    Employee.findOne = () => { employeeLookupCalled = true; throw new Error("Unexpected employee lookup"); };
    try {
        const res = response();
        await delegateWorkAssignment(request({
            body: { assignedTo: IDS.otherEmployee, givenDays: 3 },
            user: { userId: IDS.employee, employeeId: IDS.employee, role: "team_leader" }
        }), res);
        assert.equal(res.statusCode, 403);
        assert.equal(employeeLookupCalled, false);
    } finally {
        WorkAssignment.findById = originals.workFindById;
        Employee.findOne = originals.employeeFindOne;
    }
});

test("team leader cannot delegate work to an employee in another team", async () => {
    const actor = {
        _id: new mongoose.Types.ObjectId(IDS.employee),
        department: new mongoose.Types.ObjectId(IDS.department),
        team: new mongoose.Types.ObjectId(IDS.team),
        designation: { name: "Team Leader" }
    };
    const outsideMember = {
        _id: new mongoose.Types.ObjectId(IDS.otherEmployee),
        department: new mongoose.Types.ObjectId(IDS.department),
        team: new mongoose.Types.ObjectId(IDS.otherDepartment),
        designation: { name: "Engineer" }
    };
    let employeeLookups = 0;
    WorkAssignment.findById = async () => ({
        _id: new mongoose.Types.ObjectId(IDS.assignment),
        assignedTo: new mongoose.Types.ObjectId(IDS.employee),
        status: "in_progress",
        department: new mongoose.Types.ObjectId(IDS.department),
        team: new mongoose.Types.ObjectId(IDS.team),
        rootAssignment: new mongoose.Types.ObjectId(IDS.assignment),
        delegationDepth: 0,
        priority: "medium",
        title: "Production report",
        description: ""
    });
    Employee.findOne = () => employeeQuery(employeeLookups++ === 0 ? actor : outsideMember);
    try {
        const res = response();
        await delegateWorkAssignment(request({
            body: { assignedTo: IDS.otherEmployee, givenDays: 3 },
            user: { userId: IDS.employee, employeeId: IDS.employee, role: "team_leader" }
        }), res);
        assert.equal(res.statusCode, 400);
        assert.match(res.body.message, /active employee from your team/);
        assert.equal(employeeLookups, 2);
    } finally {
        WorkAssignment.findById = originals.workFindById;
        Employee.findOne = originals.employeeFindOne;
    }
});

test("manager cannot create an assignment outside their department", async () => {
    const manager = {
        _id: new mongoose.Types.ObjectId(IDS.manager),
        department: new mongoose.Types.ObjectId(IDS.department),
        designation: { name: "Manager" }
    };
    let teamLookupCalled = false;
    Employee.findOne = () => employeeQuery(manager);
    Team.findOne = () => { teamLookupCalled = true; throw new Error("Cross-department lookup must not run"); };
    try {
        const res = response();
        await createWorkAssignment(request({
            body: {
                title: "Cross department task",
                department: IDS.otherDepartment,
                team: IDS.team,
                assignedTo: IDS.otherEmployee,
                givenDays: 4
            },
            user: { userId: IDS.manager, employeeId: IDS.manager, role: "manager" }
        }), res);
        assert.equal(res.statusCode, 403);
        assert.equal(teamLookupCalled, false);
    } finally {
        Employee.findOne = originals.employeeFindOne;
        Team.findOne = originals.teamFindOne;
    }
});


test("Team Leader work visibility is limited to own assignments and own delegations", () => {
    const filter = getTeamLeaderWorkFilter(IDS.employee);
    assert.deepEqual(filter, {
        $or: [
            { assignedTo: IDS.employee },
            { assignedBy: IDS.employee }
        ]
    });
    assert.equal("team" in filter, false);
});

test.after(() => {
    Employee.findOne = originals.employeeFindOne;
    Team.findOne = originals.teamFindOne;
    WorkAssignment.findOne = originals.workFindOne;
    WorkAssignment.findById = originals.workFindById;
    WorkAssignment.countDocuments = originals.workCount;
    WorkAssignment.findOneAndUpdate = originals.workFindOneAndUpdate;
});
