package com.tableeditor.api;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

import com.tableeditor.collab.SheetNotFoundException;
import com.tableeditor.collab.StaleBaseException;

@RestControllerAdvice
public class ApiExceptionHandler {

    @ExceptionHandler(SheetNotFoundException.class)
    public ProblemDetail notFound(SheetNotFoundException e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.NOT_FOUND, e.getMessage());
    }

    @ExceptionHandler(StaleBaseException.class)
    public ProblemDetail stale(StaleBaseException e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, e.getMessage());
    }
}
