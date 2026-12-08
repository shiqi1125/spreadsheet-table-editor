package com.tableeditor.api;

import static org.hamcrest.Matchers.hasSize;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

import com.tableeditor.TestSheets;
import com.tableeditor.collab.CollabService;
import com.tableeditor.collab.LogEntry;
import com.tableeditor.collab.SheetNotFoundException;
import com.tableeditor.model.Op;
import com.tableeditor.model.SheetState;
import com.tableeditor.persistence.SheetSummary;

@WebMvcTest(SheetController.class)
class SheetControllerTest {

    @Autowired
    MockMvc mvc;

    @MockBean
    CollabService collab;

    @Test
    void listsSheets() throws Exception {
        when(collab.list()).thenReturn(List.of(new SheetSummary("s1", "Budget", 4, Instant.parse("2027-01-02T03:04:05Z"))));
        mvc.perform(get("/api/sheets"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].name").value("Budget"))
                .andExpect(jsonPath("$[0].updatedAt").value("2027-01-02T03:04:05Z"));
    }

    @Test
    void createsASheet() throws Exception {
        when(collab.create("Roadmap")).thenReturn(new SheetSummary("s2", "Roadmap", 0, Instant.now()));
        mvc.perform(post("/api/sheets").contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"  Roadmap \"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value("s2"));
    }

    @Test
    void validatesTheName() throws Exception {
        mvc.perform(post("/api/sheets").contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"\"}"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void returnsTheCurrentStateInTheClientFormat() throws Exception {
        SheetState s = TestSheets.sheet(List.of("a"), List.of("c1"));
        s.apply(new Op.SetCell("a", "c1", "=1+1"), 1);
        when(collab.snapshot("s1")).thenReturn(s);
        mvc.perform(get("/api/sheets/s1"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(1))
                .andExpect(jsonPath("$.rows[0].parentId").isEmpty())
                .andExpect(jsonPath("$.columns[0].type").value("text"))
                .andExpect(jsonPath("$.cells['a:c1'].raw").value("=1+1"));
    }

    @Test
    void unknownSheetIs404() throws Exception {
        when(collab.snapshot("nope")).thenThrow(new SheetNotFoundException("nope"));
        mvc.perform(get("/api/sheets/nope")).andExpect(status().isNotFound());
    }

    @Test
    void renamesAndDeletes() throws Exception {
        when(collab.rename("s1", "New")).thenReturn(new SheetSummary("s1", "New", 3, Instant.now()));
        mvc.perform(patch("/api/sheets/s1").contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"New\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.name").value("New"));
        mvc.perform(delete("/api/sheets/s1")).andExpect(status().isNoContent());
        verify(collab).delete("s1");
        doThrow(new SheetNotFoundException("gone")).when(collab).delete("gone");
        mvc.perform(delete("/api/sheets/gone")).andExpect(status().isNotFound());
    }

    @Test
    void returnsOpHistory() throws Exception {
        when(collab.opsSince("s1", 2)).thenReturn(List.of(new LogEntry(3, "o3", "u1", new Op.DeleteRow("a"))));
        mvc.perform(get("/api/sheets/s1/ops").param("since", "2"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(1)))
                .andExpect(jsonPath("$[0].op.kind").value("deleteRow"));
    }

    @Test
    void importsABatchOfOps() throws Exception {
        when(collab.importOps(eq("s1"), anyList())).thenReturn(12L);
        mvc.perform(post("/api/sheets/s1/ops").contentType(MediaType.APPLICATION_JSON).content("""
                {"ops":[{"kind":"insertRow","row":{"id":"r1","parentId":null},"afterRowId":null},
                        {"kind":"setCell","rowId":"r1","colId":"c1","value":3}]}"""))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(12))
                .andExpect(jsonPath("$.applied").value(2));
        mvc.perform(post("/api/sheets/s1/ops").contentType(MediaType.APPLICATION_JSON).content("{\"ops\":[]}"))
                .andExpect(status().isBadRequest());
        verify(collab).importOps(eq("s1"), any());
    }
}
